/**
 * Phase 2 acceptance (CLAUDE.md section 11): "a run on 3 firms adds partners
 * with honest email statuses and source URLs, with zero addresses lacking a
 * source." Fake web, search and LLM; real Postgres.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { htmlToPage, type Page } from "@/lib/integrations/extract";
import type { Llm, LlmRequest } from "@/lib/integrations/llm";
import type { SearchProvider, SearchResult } from "@/lib/integrations/search";
import { createRun, inlineStep, loadSources, RunLog, type Deps } from "@/lib/pipelines/common";
import { discoverFirm } from "@/lib/pipelines/discover-firms";
import { discoverFounders } from "@/lib/pipelines/discover-founders";
import { archivePastDeadlines, discoverOpportunities } from "@/lib/pipelines/discover-opps";
import { scoreOpportunities } from "@/lib/opportunities/fit";
import { matchPeople } from "@/lib/people/match";
import { listPeople } from "@/lib/roster/queries";
import { buildInventory } from "@/lib/profile/inventory";

const url = process.env.TEST_DATABASE_URL;

const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><main>${body}</main></body></html>`;

// ---- a tiny fake web ----
const WEB: Record<string, string> = {
  "https://www.examplelaw.in": page("Example Law LLP", `<a href="/practices/tmt">Technology, Media &amp; Telecom</a> <a href="/careers">Careers</a>`),
  "https://www.examplelaw.in/practices/tmt": readFileSync("tests/fixtures/firm-team.html", "utf8"),
  "https://www.examplelaw.in/people/asha-rao": page(
    "Asha Rao",
    `<h1>Asha Rao</h1><p>Partner, TMT.</p><p>She advised a satellite operator on its GMPCS authorisation under the Telecommunications Act, 2023.</p><p>Education: B.A. LL.B. (Hons.), Example National Law University.</p>`,
  ),
  "https://www.examplelaw.in/people/vikram-shah": page("Vikram Shah", `<h1>Vikram Shah</h1><p>Partner, Data Protection.</p>`),
  "https://www.examplelaw.in/people/meera-iyer": page("Meera Iyer", `<h1>Meera Iyer</h1><p>Senior Associate, Fintech.</p>`),

  "https://betapartners.in": page("Beta Partners", `<a href="/technology-team">Technology team</a>`),
  "https://betapartners.in/technology-team": page(
    "Technology team | Beta Partners",
    `<h2>Technology Law</h2><div><h3>Kiran Mehta</h3><p>Partner, Technology</p><p>Write to us at info@betapartners.in</p></div>`,
  ),

  "https://gammalaw.in": page("Gamma Law", `<a href="/tmt-people">TMT people</a>`),
  "https://gammalaw.in/tmt-people": page(
    "TMT | Gamma Law",
    `<h2>TMT practice</h2><div><h3>Nina Das</h3><p>Partner, TMT</p><p>nina.das@gammalaw.in</p></div><div><h3>Ola Gomez</h3><p>Of Counsel, Telecom</p></div>`,
  ),

  "https://news.example/legaltech-list": page(
    "20 Indian legal tech startups",
    `<h1>Legal tech startups in India</h1><h2>LexBot</h2><p>LexBot helps lawyers review contracts with AI. Founded by Priya Nair (Co-founder &amp; CEO).</p><a href="https://lexbot.in">lexbot.in</a>`,
  ),
  "https://lexbot.in": page("LexBot", `<p>AI contract review.</p><a href="/about">About us</a><p>Contact: hello@lexbot.in</p>`),
  "https://lexbot.in/about": page("About LexBot", `<p>Priya Nair founded LexBot in 2024.</p>`),
  "https://jobs.example/feed": `<?xml version="1.0"?><rss version="2.0"><channel>
    <item><title>Internship at TechLaw Chambers: data protection team</title><link>https://jobs.example/techlaw-internship</link><description>Apply for the technology law internship.</description></item>
    <item><title>Criminal law moot court results</title><link>https://jobs.example/moot</link><description>Results.</description></item>
  </channel></rss>`,
  "https://jobs.example/techlaw-internship": page(
    "Internship at TechLaw Chambers",
    `<h1>Internship at TechLaw Chambers</h1><p>TechLaw Chambers, New Delhi, invites applications for its data protection internship.</p><p>Last date to apply: 15 January 2027</p><a href="https://techlaw.example/apply">Apply here</a>`,
  ),
};

async function fakeFetchPage(u: string): Promise<Page> {
  const html = WEB[u];
  if (!html) throw new Error("404");
  return htmlToPage(u, html);
}

// ---- fake search ----
const search: SearchProvider = {
  name: "fake",
  async search(q): Promise<SearchResult[]> {
    if (q.includes("Gamma Law") && q.includes("official website"))
      return [{ title: "Gamma Law | Home", url: "https://gammalaw.in", snippet: "Gamma Law is a technology law firm." }];
    if (q.startsWith("site:")) return [];
    if (q === "legal tech India founders") return [{ title: "20 Indian legal tech startups", url: "https://news.example/legaltech-list", snippet: "" }];
    if (q.includes('"Asha Rao"'))
      return [
        { title: "Asha Rao - Example Law LLP | LinkedIn", url: "https://in.linkedin.com/in/asharao", snippet: "Partner at Example Law LLP. Example National Law University." },
      ];
    if (q.includes('"Vikram Shah"'))
      // Same name, different firm: must be rejected.
      return [{ title: "Vikram Shah - Acme Corp | LinkedIn", url: "https://www.linkedin.com/in/vikram-shah-acme", snippet: "Engineer at Acme Corp" }];
    return [];
  },
};

// ---- fake LLM: canned answers by page, including hallucinations ----
const llm: Llm = {
  async object<T>(req: LlmRequest<T>): Promise<T> {
    const pageUrl = req.prompt.match(/Page: (\S+)/)?.[1] ?? "";
    const P = (name: string, role: string, practice: string, profileUrl = "", email = "") => ({ name, role, practice, profileUrl, email });
    let out: unknown;
    if (req.task === "scout" && pageUrl.endsWith("/practices/tmt")) {
      out = {
        people: [
          P("Asha Rao", "Partner, TMT", "TMT", "/people/asha-rao", "asha.rao@examplelaw.in"),
          P("Vikram Shah", "Partner, Data Protection", "Data Protection", "/people/vikram-shah", "vikram.shah@examplelaw.in"),
          P("Meera Iyer", "Senior Associate, Fintech", "Fintech", "/people/meera-iyer"),
          P("Rohan Gupta", "Associate, Corporate", "Corporate"), // not senior: skipped
          P("Ghost Partner", "Partner, TMT", "TMT", "", "ghost@examplelaw.in"), // hallucinated: not on page
        ],
      };
    } else if (req.task === "scout" && pageUrl.endsWith("/technology-team")) {
      out = { people: [P("Kiran Mehta", "Partner, Technology", "Technology", "", "kiran.mehta@betapartners.in")] }; // email not on page
    } else if (req.task === "scout" && pageUrl.endsWith("/tmt-people")) {
      out = { people: [P("Nina Das", "Partner, TMT", "TMT", "", "nina.das@gammalaw.in"), P("Ola Gomez", "Of Counsel, Telecom", "Telecom")] };
    } else if (req.task === "enricher" && pageUrl.endsWith("/asha-rao")) {
      out = {
        quote: "She advised a satellite operator on its GMPCS authorisation under the Telecommunications Act, 2023.",
        hook: "Advised a satellite operator on GMPCS authorisation under the 2023 Telecom Act",
        focus: "telecom licensing",
        practiceTags: ["telecom"],
      };
    } else if (req.task === "enricher") {
      // A made-up quote: the hook must be dropped.
      out = { quote: "Won the Global Lawyer of the Year award.", hook: "Award-winning lawyer", focus: "data protection", practiceTags: [] };
    } else if (req.task === "scout" && pageUrl.endsWith("/legaltech-list")) {
      out = {
        companies: [
          {
            company: "LexBot",
            website: "https://lexbot.in",
            oneLiner: "AI contract review for lawyers",
            founders: [
              { name: "Priya Nair", role: "Co-founder & CEO" },
              { name: "Invented Person", role: "CTO" }, // not on the page
            ],
            email: "",
          },
          { company: "Imaginary Legal AI", website: "", oneLiner: "x", founders: [{ name: "Nobody", role: "Founder" }], email: "" },
        ],
      };
    } else if (req.task === "match-scorer") {
      const telecom = req.prompt.includes("telecom");
      out = telecom
        ? { score: 4.6, reason: "Telecom licensing, next to her DoT work.", inventoryRefs: ["EX-EX-1", "EX-GHOST-3"] }
        : { score: 4, reason: "Generic.", inventoryRefs: [] };
    } else if (req.task === "fit-scorer") {
      const ineligible = req.prompt.includes("Second-year moot fellowship");
      out = {
        score: ineligible ? 4.5 : 4.2,
        reason: ineligible ? "Topic fits." : "Data protection internship matches her DPDP work.",
        biggestGap: "No litigation experience.",
        eligible: ineligible ? "no" : "yes",
        eligibility: ineligible ? "Open to second-year students only." : "",
        inventoryRefs: ["EX-EX-1", "EX-MADE-UP-9"],
      };
    } else if (req.task === "scout" && pageUrl.endsWith("/techlaw-internship")) {
      out = {
        isOpportunity: true,
        relevantToTechLaw: true,
        title: "Internship at TechLaw Chambers",
        organisation: "TechLaw Chambers",
        location: "New Delhi",
        type: "internship",
        deadlineText: "15 January 2027",
        applyUrl: "https://techlaw.example/apply",
        summary: "Data protection internship for law students.",
      };
    } else {
      out = { people: [] };
    }
    return out as T;
  },
};

describe.skipIf(!url)("discovery against Postgres", () => {
  let pool: Pool;
  let db: Db;
  let deps: Deps;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    db = drizzle(pool, { schema }) as unknown as Db;
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  afterAll(async () => pool?.end());

  beforeEach(async () => {
    await db.execute(
      sql`truncate people, organizations, emails, opportunities, discovery_runs, search_cache, page_cache, llm_usage restart identity cascade`,
    );
    deps = {
      db,
      search,
      llm,
      fetchPage: fakeFetchPage,
      fetchText: async (u) => WEB[u] ?? Promise.reject(new Error("404")),
      mx: async (d) => d === "examplelaw.in", // betapartners.in has no mail server
      inventory: buildInventory(
        "## People she has worked with\n\n| Person | Firm | Team | When |\n|---|---|---|---|\n| Nina Das | Gamma Law, Delhi | TMT | Mar 2026 |\n\nAlumni signal for warm-matching: \"Example National Law University\".",
        "file",
      ),
      step: inlineStep,
      now: () => new Date("2026-12-31T05:00:00Z"),
    };
  });

  async function seedFirms() {
    const mk = (name: string, website: string | null) =>
      db
        .insert(schema.organizations)
        .values({ name, nameKey: name.toLowerCase(), type: "law_firm", website, domain: website ? new URL(website).hostname.replace(/^www\./, "") : null })
        .returning()
        .then((r) => r[0]);
    return [await mk("Example Law LLP", "https://www.examplelaw.in"), await mk("Beta Partners", "https://betapartners.in"), await mk("Gamma Law", null)];
  }

  async function runFirms(firms: { id: string }[]) {
    const runId = await createRun(db, "firms", null, "manual");
    const log = new RunLog(db, runId);
    for (const f of firms) await discoverFirm(deps, f.id, log);
    await log.flush("done");
    return log;
  }

  async function everyone() {
    const rows = await db.select().from(schema.people).orderBy(schema.people.name);
    const mail = await db.select().from(schema.emails);
    return rows.map((p) => ({ ...p, emails: mail.filter((e) => e.personId === p.id) }));
  }

  it("adds senior TMT people from 3 firms with honest emails, every one with a source", async () => {
    const firms = await seedFirms();
    const log = await runFirms(firms);
    const ppl = await everyone();

    expect(ppl.map((p) => p.name)).toEqual(["Asha Rao", "Kiran Mehta", "Meera Iyer", "Nina Das", "Ola Gomez", "Vikram Shah"]);
    expect(ppl.find((p) => p.name === "Rohan Gupta")).toBeUndefined(); // not senior
    expect(ppl.find((p) => p.name === "Ghost Partner")).toBeUndefined(); // hallucinated

    // The acceptance line: zero addresses lacking a source.
    const allEmails = await db.select().from(schema.emails);
    expect(allEmails.length).toBeGreaterThan(0);
    for (const e of allEmails) expect(e.sourceUrl?.trim()).toBeTruthy();

    const byName = Object.fromEntries(ppl.map((p) => [p.name, p]));
    expect(byName["Asha Rao"].emails.map((e) => [e.address, e.status, e.sourceUrl])).toEqual([
      ["asha.rao@examplelaw.in", "found", "https://www.examplelaw.in/practices/tmt"],
    ]);
    // Decoded from Cloudflare protection on the team page.
    expect(byName["Vikram Shah"].emails.map((e) => e.status)).toEqual(["found"]);
    // Guessed from 2 confirmed first.last addresses, clearly labelled.
    const meera = byName["Meera Iyer"].emails;
    expect(meera.map((e) => [e.address, e.status])).toEqual([["meera.iyer@examplelaw.in", "pattern"]]);
    expect(meera[0].sourceUrl).toMatch(/first\.last pattern \(2 confirmed/);
    // Email the LLM claimed but the page doesn't show, and no MX: nothing stored.
    expect(byName["Kiran Mehta"].emails).toEqual([]);
    // Gamma: website found by search, email on page.
    expect(byName["Nina Das"].emails.map((e) => e.status)).toEqual(["found"]);

    const [example] = await db.select().from(schema.organizations).where(eq(schema.organizations.name, "Example Law LLP"));
    expect(example.emailPattern).toBe("first.last");
    const [gamma] = await db.select().from(schema.organizations).where(eq(schema.organizations.name, "Gamma Law"));
    expect(gamma.domain).toBe("gammalaw.in");

    // LinkedIn only when the search snippet names the person AND the firm.
    expect(byName["Asha Rao"].linkedinUrl).toBe("https://www.linkedin.com/in/asharao");
    expect(byName["Vikram Shah"].linkedinUrl).toBeNull();

    // Hook only when backed by a sentence on the page.
    expect(byName["Asha Rao"].hook).toMatch(/GMPCS/);
    expect(byName["Vikram Shah"].hook).toBeNull();

    // Warm leads.
    expect(byName["Nina Das"].warmType).toBe("worked_with");
    expect(byName["Asha Rao"].warmType).toBe("alumni_unverified");
    expect(byName["Asha Rao"].seniority).toBe("partner");
    expect(byName["Ola Gomez"].seniority).toBe("counsel");

    expect(log.stats).toMatchObject({ peopleNew: 6, emailsFound: 3, emailsPattern: 1, linkedinFound: 1 });
    const [run] = await db.select().from(schema.discoveryRuns);
    expect(run.status).toBe("done");
    expect(run.log.join("\n")).toMatch(/Beta Partners: done\. 1 new, 0 emails found on public pages, 0 guessed/);
  });

  it("never guesses an address when the firm's domain has no mail server", async () => {
    deps.mx = async () => false;
    const [example] = await seedFirms();
    const log = await runFirms([example]);
    const meera = (await everyone()).find((p) => p.name === "Meera Iyer")!;
    expect(meera.emails).toEqual([]);
    expect(log.stats.emailsPattern ?? 0).toBe(0);
    const [run] = await db.select().from(schema.discoveryRuns);
    expect(run.log.join("\n")).toMatch(/doesn't accept email \(no MX record\)/);
  });

  it("a second run adds no duplicates and never overwrites her edits", async () => {
    const firms = await seedFirms();
    await runFirms(firms);
    const [asha] = await db.select().from(schema.people).where(eq(schema.people.name, "Asha Rao"));
    await db.update(schema.people).set({ hook: "Her own line", humanEditedFields: ["hook"] }).where(eq(schema.people.id, asha.id));

    const log = await runFirms(firms);
    expect(log.stats.peopleNew ?? 0).toBe(0);
    expect((await everyone()).length).toBe(6);
    const [after] = await db.select().from(schema.people).where(eq(schema.people.id, asha.id));
    expect(after.hook).toBe("Her own line");
    expect((await db.select().from(schema.emails)).length).toBe(4);
  });

  it("finds legal-tech founders named on the page, with the company's public contact", async () => {
    const runId = await createRun(db, "founders", null, "manual");
    const log = new RunLog(db, runId);
    await discoverFounders(deps, log, { opportunities: [], keywords: { topic: [], opportunity: [] }, founders: { queries: ["legal tech India founders"] } });
    const ppl = await everyone();
    expect(ppl.map((p) => [p.name, p.arena, p.seniority, p.focus])).toEqual([["Priya Nair", "legal_tech", "founder", "AI contract review for lawyers"]]);
    expect(ppl[0].emails.map((e) => [e.address, e.status, e.sourceUrl])).toEqual([["hello@lexbot.in", "found", "https://lexbot.in"]]);
    const [org] = await db.select().from(schema.organizations);
    expect([org.name, org.type, org.domain]).toEqual(["LexBot", "legal_tech", "lexbot.in"]);
  });

  it("scores opportunities strictly, against real inventory items only, and re-scores when the inventory changes", async () => {
    const mk = (title: string) =>
      db.insert(schema.opportunities).values({ title, type: "internship", dedupeKey: `title:${title}` }).returning().then((r) => r[0]);
    const good = await mk("Data protection internship");
    const bad = await mk("Second-year moot fellowship");
    const inventory = buildInventory(readFileSync("profile.example/inventory.md", "utf8"), "file");
    let calls = 0;
    const counting = { object: async <T,>(req: LlmRequest<T>) => (calls++, llm.object(req)) };

    expect(await scoreOpportunities({ db, llm: counting, inventory, now: deps.now }, 10)).toEqual({ scored: 2, failed: 0 });
    const rows = Object.fromEntries((await db.select().from(schema.opportunities)).map((o) => [o.id, o]));
    expect([rows[good.id].fitScore, rows[good.id].fitRefs, rows[good.id].fitGap]).toEqual([4, ["EX-EX-1"], "No litigation experience."]);
    // Not eligible: capped, and the reason leads the gap.
    expect(rows[bad.id].fitScore).toBe(1.5);
    expect(rows[bad.id].fitGap).toMatch(/^Open to second-year students only\./);

    // Same inventory: nothing to do.
    expect((await scoreOpportunities({ db, llm: counting, inventory, now: deps.now }, 10)).scored).toBe(0);
    expect(calls).toBe(2);
    // Edited inventory: everything is re-scored.
    const edited = buildInventory(`${inventory.markdown}\n- **EX-EX-2** Another item.`, "file");
    expect((await scoreOpportunities({ db, llm: counting, inventory: edited, now: deps.now }, 10)).scored).toBe(2);
    // No inventory: nothing is scored, with a clear message.
    expect((await scoreOpportunities({ db, llm: counting, inventory: null, now: deps.now }, 10)).message).toMatch(/inventory/);
  });

  it("ranks people by how close their work is to hers, and the sheet lists the closest first", async () => {
    const firms = await seedFirms();
    await runFirms(firms.slice(0, 1)); // Asha (telecom), Vikram, Meera
    const inventory = buildInventory(readFileSync("profile.example/inventory.md", "utf8"), "file");
    const r = await matchPeople({ db, llm, inventory, now: deps.now }, 10);
    expect(r).toMatchObject({ scored: 3, failed: 0 });

    const ppl = Object.fromEntries((await db.select().from(schema.people)).map((p) => [p.name, p]));
    // Asha's hook mentions telecom: a real project behind it; the ghost ID is dropped.
    expect([ppl["Asha Rao"].matchScore, ppl["Asha Rao"].matchRefs]).toEqual([4.5, ["EX-EX-1"]]);
    // No project behind it: capped at 2.5.
    expect(ppl["Vikram Shah"].matchScore).toBe(2.5);

    const sheet = await listPeople(db);
    expect(sheet[0].name).toBe("Asha Rao");

    // Same inventory: nothing to redo. Edited inventory: everyone again.
    expect((await matchPeople({ db, llm, inventory, now: deps.now }, 10)).scored).toBe(0);
    const edited = buildInventory(`${inventory.markdown}\n- **EX-EX-9** New.`, "file");
    expect((await matchPeople({ db, llm, inventory: edited, now: deps.now }, 10)).scored).toBe(3);
  });

  it("finds tech-law opportunities with real deadlines and archives past ones", async () => {
    const runId = await createRun(db, "opportunities", null, "manual");
    const log = new RunLog(db, runId);
    const config = {
      opportunities: [{ name: "Fake jobs", kind: "rss" as const, url: "https://jobs.example/feed" }],
      keywords: (await loadSources()).keywords,
      founders: { queries: [] },
    };
    await discoverOpportunities(deps, log, config);
    expect(log.stats.opportunitiesNew).toBe(1);

    const opps = await db.select().from(schema.opportunities);
    expect(opps.map((o) => [o.title, o.type, o.deadline, o.deadlineText, o.url, o.source])).toEqual([
      ["Internship at TechLaw Chambers", "internship", "2027-01-15", null, "https://techlaw.example/apply", "Fake jobs"],
    ]);

    await db.update(schema.opportunities).set({ deadline: "2026-12-01" });
    expect(await archivePastDeadlines(deps)).toBe(1);
  });
});
