/**
 * Pipeline 1b (CLAUDE.md 6.1): legal-tech founders, with company, a one-line
 * product description, website, public contact email and LinkedIn.
 */
import { z } from "zod";
import { emailMatchesName, isRoleAddress } from "@/lib/integrations/email-finder";
import { isBlockedHost, type Page } from "@/lib/integrations/extract";
import { matchWarm } from "@/lib/profile/inventory";
import { prompt } from "@/lib/prompts";
import { domainFrom, normName, normOrg, seniorityFromRole } from "@/lib/roster/normalize";
import {
  acceptLinkedIn,
  errorMessage,
  loadSources,
  nameOnPage,
  pageSays,
  sameSite,
  saveFoundPerson,
  upsertOrg,
  type Deps,
  type FoundEmail,
  type RunLog,
  type SourcesConfig,
} from "./common";

const MAX_LIST_PAGES = 6;
const MAX_COMPANIES = 10;

export const ScoutFounders = z.object({
  companies: z.array(
    z.object({
      company: z.string(),
      website: z.string(),
      oneLiner: z.string(),
      founders: z.array(z.object({ name: z.string(), role: z.string() })),
      email: z.string(),
    }),
  ),
});

const SKIP_HOSTS = /(linkedin|facebook|twitter|x\.com|instagram|youtube|crunchbase|tracxn|wikipedia)/;

type Company = {
  name: string;
  website: string | null;
  oneLiner: string | null;
  founders: { name: string; role: string }[];
  emails: FoundEmail[];
  sources: string[];
};

async function safeFetch(deps: Deps, log: RunLog, url: string): Promise<Page | null> {
  try {
    const page = await deps.step(`fetch ${url}`, () => deps.fetchPage(url));
    log.count("pagesFetched");
    return page;
  } catch (e) {
    log.add(`Couldn't load ${url} (${errorMessage(e)}).`);
    return null;
  }
}

export async function discoverFounders(deps: Deps, log: RunLog, config?: SourcesConfig): Promise<void> {
  const { queries } = (config ?? (await loadSources())).founders;

  // 1. Directory and article pages from search.
  const listPages = new Set<string>();
  for (const q of queries) {
    const results = await deps.step(`search ${q}`, () => deps.search.search(q, { limit: 6 }));
    for (const r of results) {
      const host = domainFrom(r.url) ?? "";
      if (!SKIP_HOSTS.test(host) && !isBlockedHost(r.url)) listPages.add(r.url);
    }
  }

  // 2. Scout each page; keep only what the page itself says.
  const system = await prompt("scout-founders");
  const companies = new Map<string, Company>();
  for (const url of [...listPages].slice(0, MAX_LIST_PAGES)) {
    const page = await safeFetch(deps, log, url);
    if (!page) continue;
    const out = await deps.step(`scout founders ${url}`, () =>
      deps.llm.object({ tier: "fast", task: "scout", system, prompt: `Page: ${url}\n\n${page.markdown}`, schema: ScoutFounders }),
    );
    for (const c of out.companies) {
      if (!c.company || !pageSays(page.text, c.company)) continue;
      const key = normOrg(c.company);
      const entry: Company = companies.get(key) ?? { name: c.company.trim(), website: null, oneLiner: null, founders: [], emails: [], sources: [] };
      entry.sources.push(url);
      const site = c.website && page.links.find((l) => l.href.startsWith(c.website) || domainFrom(l.href) === domainFrom(c.website));
      if (!entry.website && site && !SKIP_HOSTS.test(domainFrom(site.href) ?? "")) entry.website = new URL(site.href).origin;
      if (!entry.oneLiner && c.oneLiner) entry.oneLiner = c.oneLiner.trim();
      for (const f of c.founders) {
        if (nameOnPage(page.text, f.name) && !entry.founders.some((x) => normName(x.name) === normName(f.name))) {
          entry.founders.push({ name: f.name.trim(), role: pageSays(page.text, f.role) ? f.role.trim() : "Founder" });
        }
      }
      const email = c.email.trim().toLowerCase();
      if (email && page.emails.includes(email)) entry.emails.push({ address: email, status: "found", sourceUrl: url });
      companies.set(key, entry);
    }
  }

  const withFounders = [...companies.values()].filter((c) => c.founders.length > 0).slice(0, MAX_COMPANIES);
  log.add(`Found ${withFounders.length} legal-tech ${withFounders.length === 1 ? "company" : "companies"} with named founders.`);

  // 3. Each company's own site: confirm founders, find a public contact.
  for (const c of withFounders) {
    let homeText = "";
    if (c.website) {
      const home = await safeFetch(deps, log, c.website);
      if (home) {
        c.sources.push(c.website);
        homeText = home.text;
        const about = home.links.find((l) => sameSite(l.href, domainFrom(c.website)!) && /(about|team|founder|people|contact)/i.test(`${l.href} ${l.text}`));
        const aboutPage = about ? await safeFetch(deps, log, about.href) : null;
        for (const p of [home, aboutPage]) {
          if (!p) continue;
          homeText += ` ${p.text}`;
          for (const e of p.emails) {
            if (e.endsWith(`@${domainFrom(c.website)}`) && !c.emails.some((x) => x.address === e)) {
              c.emails.push({ address: e, status: "found", sourceUrl: p.url });
            }
          }
          if (p !== home) c.sources.push(p.url);
        }
      }
    }

    const org = await upsertOrg(deps.db, {
      name: c.name,
      type: "legal_tech",
      website: c.website,
      domain: c.website ? domainFrom(c.website) : null,
    });

    for (const f of c.founders) {
      // A founder's own address if one fits; otherwise the company's public inbox.
      const own = c.emails.filter((e) => emailMatchesName(e.address, f.name) && !isRoleAddress(e.address));
      const inbox = c.emails.filter((e) => isRoleAddress(e.address));
      const mine = own.length ? own : inbox.slice(0, 1);

      let linkedinUrl: string | null = null;
      let evidence = homeText;
      const results = await deps.step(`linkedin ${f.name} ${c.name}`, () =>
        deps.search.search(`"${f.name}" "${c.name}" site:linkedin.com/in`, { limit: 5 }),
      );
      for (const r of results) {
        const url = acceptLinkedIn(r, f.name, c.name);
        if (url) {
          linkedinUrl = url;
          evidence += ` ${r.title} ${r.snippet}`;
          break;
        }
      }
      const warm = matchWarm(deps.inventory, { name: f.name, orgName: c.name }, evidence);
      const saved = await saveFoundPerson(
        deps.db,
        org,
        {
          name: f.name,
          arena: "legal_tech",
          role: f.role,
          seniority: seniorityFromRole(f.role) === "other" ? "founder" : seniorityFromRole(f.role),
          linkedinUrl,
          warmType: warm?.warmType ?? null,
          warmNote: warm?.note ?? null,
          hook: c.oneLiner ? `${c.name}: ${c.oneLiner}` : null,
          focus: c.oneLiner,
          city: null,
          sourceUrls: [...new Set(c.sources)],
          emails: mine,
        },
        deps.now(),
      );
      log.count(saved.isNew ? "peopleNew" : "peopleUpdated");
      if (linkedinUrl) log.count("linkedinFound");
      log.count("emailsFound", saved.emailsAdded.length);
    }
  }
  const s = log.stats;
  log.add(`Founders: ${s.peopleNew ?? 0} new, ${s.emailsFound ?? 0} public emails, ${s.linkedinFound ?? 0} LinkedIn profiles (from search results).`);
}
