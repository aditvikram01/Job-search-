/**
 * Pipeline 1a (CLAUDE.md 6.1): TMT partners, counsel and senior associates
 * at one firm, with honest email statuses and a source for everything.
 */
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { emails, organizations, people } from "@/lib/db/schema";
import {
  applyPattern,
  emailMatchesName,
  hunterFind,
  inferPattern,
  isRoleAddress,
  type KnownEmail,
} from "@/lib/integrations/email-finder";
import { BlockedUrlError, type Page } from "@/lib/integrations/extract";
import { matchWarm } from "@/lib/profile/inventory";
import { prompt } from "@/lib/prompts";
import { domainFrom, normName, normOrg, seniorityFromRole } from "@/lib/roster/normalize";
import {
  acceptLinkedIn,
  errorMessage,
  nameOnPage,
  pageSays,
  sameSite,
  saveFoundPerson,
  type Deps,
  type FoundEmail,
  type FoundPerson,
  type RunLog,
} from "./common";

const MAX_TEAM_PAGES = 5;
const MAX_PEOPLE = 12;
const MAX_PROFILES = 8;
const MAX_HUNTER = 5;

export const TMT_WORDS =
  /\b(tmt|technology|technologies|tech|telecom\w*|media|data|privacy|cyber\w*|fintech|payments?|digital|artificial intelligence|ai|internet|platforms?|intellectual property|ip|e-?commerce)\b/i;
const SENIOR = /\b(partner|counsel|senior associate|principal associate|director|head|of counsel)\b/i;
const TEAM_LINK = /(team|people|professionals|lawyers|our-people|expertise|practice|who-we-are|partners)/i;

export const ScoutPeople = z.object({
  people: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
      practice: z.string(),
      profileUrl: z.string(),
      email: z.string(),
    }),
  ),
});

export const Enrich = z.object({
  quote: z.string(),
  hook: z.string(),
  focus: z.string(),
  practiceTags: z.array(z.string()),
});

type Candidate = {
  name: string;
  role: string | null;
  practice: string | null;
  profileUrl: string | null;
  emails: FoundEmail[];
  sources: string[];
  evidence: string; // public text about them, for the alumni check
  hook: string | null;
  focus: string | null;
  linkedinUrl: string | null;
};

/** Rank pages that look like a TMT team or a people listing. */
export function scoreTeamUrl(url: string, text: string): number {
  const s = `${url} ${text}`.toLowerCase();
  let score = 0;
  if (TMT_WORDS.test(s)) score += 2;
  if (TEAM_LINK.test(s)) score += 1;
  if (/\/(people|team|professionals|lawyers)\//.test(url)) score -= 1; // a single profile, not a list
  if (/(blog|news|insight|publication|event|careers|\.pdf$)/.test(s)) score -= 3;
  return score;
}

async function safeFetch(deps: Deps, log: RunLog, url: string): Promise<Page | null> {
  try {
    const page = await deps.step(`fetch ${url}`, () => deps.fetchPage(url));
    log.count("pagesFetched");
    return page;
  } catch (e) {
    log.add(e instanceof BlockedUrlError ? `Skipped ${url}: ${e.message}` : `Couldn't load ${url} (${errorMessage(e)}).`);
    return null;
  }
}

export async function discoverFirm(deps: Deps, orgId: string, log: RunLog): Promise<void> {
  const { db } = deps;
  let [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!org) throw new Error("That firm is no longer on the list.");
  log.add(`${org.name}: starting.`);
  const before = { ...log.stats };
  const delta = (k: keyof typeof before) => (log.stats[k] ?? 0) - (before[k] ?? 0);

  // 1. The firm's own website.
  let domain = org.domain ?? domainFrom(org.website);
  let home = org.website ? await safeFetch(deps, log, org.website) : null;
  if (!domain || !home) {
    const results = await deps.step(`search site ${org.name}`, () =>
      deps.search.search(`"${org.name}" law firm India official website`, { limit: 5 }),
    );
    const firstWord = normOrg(org.name).split(" ")[0];
    const site = results.find((r) => {
      const d = domainFrom(r.url);
      return d && !/linkedin|wikipedia|facebook|twitter|x\.com|instagram|chambers|legal500|barandbench|livelaw/.test(d) && d.includes(firstWord.slice(0, 4));
    });
    if (site) {
      domain = domainFrom(site.url);
      const website = new URL(site.url).origin;
      home = home ?? (await safeFetch(deps, log, website));
      [org] = await db
        .update(organizations)
        .set({ website: org.website ?? website, domain: org.domain ?? domain })
        .where(eq(organizations.id, org.id))
        .returning();
    }
  }
  if (!domain) {
    log.add(`${org.name}: couldn't find the firm's website, so nothing was searched. Add it on the firm's row.`);
    return;
  }

  // 2. Candidate team pages: the site's own links, then a site search.
  const candidates = new Map<string, number>();
  for (const l of home?.links ?? []) {
    if (sameSite(l.href, domain)) candidates.set(l.href, Math.max(candidates.get(l.href) ?? -9, scoreTeamUrl(l.href, l.text)));
  }
  const found = await deps.step(`search team ${domain}`, () =>
    deps.search.search(
      `site:${domain} (technology OR TMT OR telecom OR "data protection" OR fintech) (team OR people OR partners)`,
      { limit: 8 },
    ),
  );
  for (const r of found) {
    if (sameSite(r.url, domain)) candidates.set(r.url, Math.max(candidates.get(r.url) ?? -9, scoreTeamUrl(r.url, `${r.title} ${r.snippet}`) + 1));
  }
  const teamPages = [...candidates.entries()]
    .filter(([, s]) => s >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_TEAM_PAGES)
    .map(([u]) => u);
  if (teamPages.length === 0) {
    log.add(`${org.name}: no technology or TMT team page found on ${domain}.`);
    return;
  }

  // 3. Scout each page, then verify against the page text.
  const system = await prompt("scout-people");
  const byName = new Map<string, Candidate>();
  for (const url of teamPages) {
    const page = await safeFetch(deps, log, url);
    if (!page) continue;
    const pageIsTmt = TMT_WORDS.test(`${page.title ?? ""} ${url}`);
    const out = await deps.step(`scout ${url}`, () =>
      deps.llm.object({
        tier: "fast",
        task: "scout",
        system,
        prompt: `Firm: ${org.name}\nPage: ${url}\n\n${page.markdown}`,
        schema: ScoutPeople,
      }),
    );
    for (const p of out.people) {
      const name = p.name.trim();
      if (!name || !nameOnPage(page.text, name)) continue; // the verifier: not on the page, not real
      const role = pageSays(page.text, p.role) ? p.role.trim() : null;
      const practice = pageSays(page.text, p.practice) ? p.practice.trim() : null;
      const relevant = pageIsTmt || TMT_WORDS.test(`${role ?? ""} ${practice ?? ""}`);
      if (!relevant || !role || !SENIOR.test(role)) continue;

      const key = normName(name);
      const c: Candidate = byName.get(key) ?? {
        name,
        role,
        practice,
        profileUrl: null,
        emails: [],
        sources: [],
        evidence: "",
        hook: null,
        focus: null,
        linkedinUrl: null,
      };
      c.sources.push(url);
      const link = p.profileUrl && page.links.find((l) => l.href === p.profileUrl || l.href.endsWith(p.profileUrl));
      if (!c.profileUrl && link && sameSite(link.href, domain)) c.profileUrl = link.href;
      const email = p.email.trim().toLowerCase();
      if (email && page.emails.includes(email) && emailMatchesName(email, name) && !isRoleAddress(email)) {
        c.emails.push({ address: email, status: "found", sourceUrl: url });
      }
      byName.set(key, c);
    }
  }

  const ranked = [...byName.values()]
    .sort((a, b) => Number(/partner/i.test(b.role ?? "")) - Number(/partner/i.test(a.role ?? "")))
    .slice(0, MAX_PEOPLE);
  log.add(`${org.name}: ${ranked.length} relevant ${ranked.length === 1 ? "lawyer" : "lawyers"} on ${teamPages.length} page(s).`);

  // 4. Profile pages: on-page emails and a quoted hook.
  const enricher = await prompt("enricher");
  for (const c of ranked.slice(0, MAX_PROFILES)) {
    if (!c.profileUrl) continue;
    const page = await safeFetch(deps, log, c.profileUrl);
    if (!page || !nameOnPage(page.text, c.name)) continue;
    c.sources.push(c.profileUrl);
    c.evidence += ` ${page.text}`;
    for (const email of page.emails) {
      if (emailMatchesName(email, c.name) && !isRoleAddress(email) && !c.emails.some((e) => e.address === email)) {
        c.emails.push({ address: email, status: "found", sourceUrl: c.profileUrl });
      }
    }
    try {
      const e = await deps.step(`enrich ${c.profileUrl}`, () =>
        deps.llm.object({
          tier: "fast",
          task: "enricher",
          system: enricher,
          prompt: `Person: ${c.name}, ${c.role ?? ""} at ${org.name}\nPage: ${c.profileUrl}\n\n${page.markdown}`,
          schema: Enrich,
        }),
      );
      // The hook must rest on a sentence that is really on the page.
      if (e.quote && pageSays(page.text, e.quote) && e.hook) c.hook = e.hook.trim();
      if (e.focus) c.focus = e.focus.trim();
    } catch (err) {
      log.add(`${c.name}: couldn't summarise the profile (${errorMessage(err)}).`);
    }
  }

  // 5. Email pattern from confirmed addresses (this run + already stored).
  const stored = await db
    .select({ name: people.name, email: emails.address, sourceUrl: emails.sourceUrl })
    .from(emails)
    .innerJoin(people, eq(emails.personId, people.id))
    .where(and(eq(people.orgId, org.id), inArray(emails.status, ["found", "verified"])));
  const known: KnownEmail[] = [
    ...ranked.flatMap((c) => c.emails.filter((e) => e.status === "found").map((e) => ({ name: c.name, email: e.address, sourceUrl: e.sourceUrl }))),
    ...stored.map((s) => ({ name: s.name, email: s.email, sourceUrl: s.sourceUrl ?? "" })),
  ];
  const pattern = inferPattern(domain, known);
  if (pattern) {
    await db
      .update(organizations)
      .set({ emailPattern: pattern.pattern, emailPatternConfidence: pattern.confidence })
      .where(eq(organizations.id, org.id));
    const mxOk = await deps.step(`mx ${domain}`, () => deps.mx(domain!));
    if (mxOk) {
      const sources = pattern.examples.slice(0, 3).map((x) => x.sourceUrl).join("; ");
      for (const c of ranked) {
        if (c.emails.length) continue;
        const local = applyPattern(pattern.pattern, c.name);
        if (!local) continue;
        c.emails.push({
          address: `${local}@${domain}`,
          status: "pattern",
          sourceUrl: `Guessed from the firm's ${pattern.pattern} pattern (${pattern.examples.length} confirmed: ${sources})`,
        });
      }
    } else {
      log.add(`${org.name}: ${domain} doesn't accept email (no MX record), so no addresses were guessed.`);
    }
  }

  // 6. LinkedIn from search results only (rule 2), plus warm leads.
  let hunterLeft = deps.hunterKey ? MAX_HUNTER : 0;
  for (const c of ranked) {
    const results = await deps.step(`linkedin ${c.name} ${org.name}`, () =>
      deps.search.search(`"${c.name}" "${org.name}" site:linkedin.com/in`, { limit: 5 }),
    );
    for (const r of results) {
      const url = acceptLinkedIn(r, c.name, org.name);
      if (url) {
        c.linkedinUrl = url;
        c.evidence += ` ${r.title} ${r.snippet}`;
        break;
      }
    }

    const warm = matchWarm(deps.inventory, { name: c.name, orgName: org.name }, c.evidence);
    const wantsHunter = /partner/i.test(c.role ?? "") || warm?.warmType === "worked_with";
    if (hunterLeft > 0 && wantsHunter && !c.emails.some((e) => e.status === "found" || e.status === "verified")) {
      hunterLeft--;
      try {
        const h = await deps.step(`hunter ${c.name} ${domain}`, () => hunterFind(deps.hunterKey!, c.name, domain!));
        if (h && h.email.endsWith(`@${domain}`)) {
          c.emails = c.emails.filter((e) => e.address !== h.email);
          c.emails.unshift({ address: h.email, status: h.status, sourceUrl: h.sourceUrl, verifierResult: h.raw });
        }
      } catch (err) {
        log.add(`Hunter lookup for ${c.name} failed (${errorMessage(err)}).`);
      }
    }

    const person: FoundPerson = {
      name: c.name,
      arena: "tech_law",
      role: c.role,
      seniority: seniorityFromRole(c.role),
      linkedinUrl: c.linkedinUrl,
      warmType: warm?.warmType ?? null,
      warmNote: warm?.note ?? null,
      hook: c.hook,
      focus: c.focus ?? c.practice,
      city: null,
      sourceUrls: [...new Set(c.sources)],
      emails: c.emails,
    };
    const saved = await saveFoundPerson(db, org, person, deps.now());
    log.count(saved.isNew ? "peopleNew" : "peopleUpdated");
    if (c.linkedinUrl) log.count("linkedinFound");
    for (const e of saved.emailsAdded) log.count(e.status === "pattern" ? "emailsPattern" : "emailsFound");
  }

  log.add(
    `${org.name}: done. ${delta("peopleNew")} new, ${delta("emailsFound")} emails found on public pages, ${delta("emailsPattern")} guessed from the firm's pattern (drafts only).`,
  );
}
