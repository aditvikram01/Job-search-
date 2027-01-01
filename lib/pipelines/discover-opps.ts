/**
 * Pipeline 1c (CLAUDE.md 6.1): internships, schemes, scholarships,
 * fellowships, programmes, clerkships and early roles in tech law.
 * Deadlines are real dates read from the page, or the page's own words.
 */
import { and, eq, lt } from "drizzle-orm";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { opportunities } from "@/lib/db/schema";
import { isBlockedHost, type Page } from "@/lib/integrations/extract";
import { prompt } from "@/lib/prompts";
import {
  OPPORTUNITY_TYPES,
  opportunityKey,
  parseDeadline,
  parseOpportunityType,
  safeHref,
} from "@/lib/roster/normalize";
import { errorMessage, loadSources, pageSays, type Deps, type RunLog, type SourcesConfig } from "./common";

const MAX_ITEMS_PER_SOURCE = 8;

export const ScoutOpportunity = z.object({
  isOpportunity: z.boolean(),
  relevantToTechLaw: z.boolean(),
  title: z.string(),
  organisation: z.string(),
  location: z.string(),
  type: z.enum(OPPORTUNITY_TYPES),
  deadlineText: z.string(),
  applyUrl: z.string(),
  summary: z.string(),
});

export type FeedItem = { title: string; url: string; text: string };

/** RSS 2.0 or Atom items. */
export function parseFeed(xml: string): FeedItem[] {
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" }).parse(xml);
  const asArray = <T>(x: T | T[] | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
  const text = (x: unknown): string =>
    typeof x === "string" ? x : x && typeof x === "object" && "#text" in x ? String((x as Record<string, unknown>)["#text"]) : "";
  const strip = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  const rss = asArray(doc?.rss?.channel?.item).map((i: Record<string, unknown>) => ({
    title: strip(text(i.title)),
    url: text(i.link).trim(),
    text: strip(`${text(i.description)} ${asArray(i.category as unknown).map(text).join(" ")}`),
  }));
  const atom = asArray(doc?.feed?.entry).map((e: Record<string, unknown>) => {
    const links = asArray(e.link as { href?: string; rel?: string } | { href?: string; rel?: string }[]);
    const link = links.find((l) => !l.rel || l.rel === "alternate")?.href ?? "";
    return { title: strip(text(e.title)), url: link, text: strip(`${text(e.summary)} ${text(e.content)}`) };
  });
  return [...rss, ...atom].filter((i) => i.title && /^https?:\/\//.test(i.url));
}

function keywordRegex(words: string[]): RegExp {
  const esc = words.map((w) => w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(${esc.join("|")})`, "i");
}

/** An item is worth opening only if it mentions a tech-law topic AND an opportunity. */
export function looksRelevant(item: { title: string; text: string }, kw: SourcesConfig["keywords"]): boolean {
  const hay = ` ${item.title} ${item.text} `.toLowerCase();
  return keywordRegex(kw.topic).test(hay) && keywordRegex(kw.opportunity).test(hay);
}

/** Archive anything whose real deadline has passed (CLAUDE.md 1c). */
export async function archivePastDeadlines(deps: Pick<Deps, "db" | "now">): Promise<number> {
  const today = deps.now().toISOString().slice(0, 10);
  const rows = await deps.db
    .update(opportunities)
    .set({ archived: true })
    .where(and(eq(opportunities.archived, false), lt(opportunities.deadline, today)))
    .returning({ id: opportunities.id });
  return rows.length;
}

export async function discoverOpportunities(deps: Deps, log: RunLog, config?: SourcesConfig): Promise<void> {
  const cfg = config ?? (await loadSources());
  const system = await prompt("scout-opportunity");

  for (const source of cfg.opportunities) {
    let items: FeedItem[] = [];
    try {
      if (source.kind === "rss") {
        const xml = await deps.step(`feed ${source.url}`, () => deps.fetchText(source.url));
        items = parseFeed(xml);
      } else {
        const page = await deps.step(`fetch ${source.url}`, () => deps.fetchPage(source.url));
        log.count("pagesFetched");
        items = page.links
          .filter((l) => l.text.length > 15 && !isBlockedHost(l.href))
          .map((l) => ({ title: l.text, url: l.href, text: "" }));
      }
    } catch (e) {
      log.add(`${source.name}: couldn't read it (${errorMessage(e)}). Check its URL in config/sources.yml.`);
      continue;
    }

    const relevant = items.filter((i) => looksRelevant(i, cfg.keywords));
    let opened = 0;
    let added = 0;
    for (const item of relevant) {
      if (opened >= MAX_ITEMS_PER_SOURCE) break;
      const key = opportunityKey({ url: item.url, title: item.title });
      const [seen] = await deps.db.select({ id: opportunities.id }).from(opportunities).where(eq(opportunities.dedupeKey, key)).limit(1);
      if (seen) continue; // already known: no need to spend a page fetch or an LLM call
      opened++;

      let page: Page;
      try {
        page = await deps.step(`fetch ${item.url}`, () => deps.fetchPage(item.url));
        log.count("pagesFetched");
      } catch (e) {
        log.add(`${source.name}: couldn't open "${item.title}" (${errorMessage(e)}).`);
        continue;
      }
      const o = await deps.step(`scout opp ${item.url}`, () =>
        deps.llm.object({
          tier: "fast",
          task: "scout",
          system,
          prompt: `Source: ${source.name}\nPage: ${item.url}\n\n${page.markdown}`,
          schema: ScoutOpportunity,
        }),
      );
      if (!o.isOpportunity || !o.relevantToTechLaw) continue;

      // Never guess a deadline: it must be written on the page.
      const deadlineText = o.deadlineText && pageSays(page.text, o.deadlineText) ? o.deadlineText.trim() : null;
      const deadline = parseDeadline(deadlineText);
      const applyLink = o.applyUrl && page.links.find((l) => l.href === o.applyUrl);
      const title = o.title && pageSays(page.text, o.title) ? o.title.trim() : item.title;
      const type = parseOpportunityType(o.type) ?? o.type;

      await deps.db
        .insert(opportunities)
        .values({
          title,
          orgName: o.organisation && pageSays(page.text, o.organisation) ? o.organisation.trim() : null,
          type,
          arena: "tech_law",
          location: o.location && pageSays(page.text, o.location) ? o.location.trim() : null,
          deadline,
          deadlineText: deadline ? null : deadlineText,
          url: safeHref(applyLink ? applyLink.href : item.url),
          source: source.name,
          note: o.summary ? o.summary.trim() : null,
          dedupeKey: key,
        })
        .onConflictDoNothing({ target: opportunities.dedupeKey });
      added++;
      log.count("opportunitiesNew");
    }
    log.add(`${source.name}: ${relevant.length} possibly relevant, ${added} new added.`);
  }

  const archived = await archivePastDeadlines(deps);
  if (archived) {
    log.count("archived", archived);
    log.add(`Archived ${archived} ${archived === 1 ? "opportunity" : "opportunities"} whose deadline has passed.`);
  }
}
