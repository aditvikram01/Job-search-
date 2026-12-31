import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import YAML from "yaml";
import { z } from "zod";
import type { Db } from "@/lib/db";
import {
  discoveryRuns,
  emails,
  organizations,
  pageCache,
  people,
  type RunStats,
} from "@/lib/db/schema";
import { mergeUrls } from "@/lib/excel/merge";
import type { MxChecker } from "@/lib/integrations/email-finder";
import type { Page } from "@/lib/integrations/extract";
import type { Llm } from "@/lib/integrations/llm";
import type { SearchProvider } from "@/lib/integrations/search";
import type { Inventory } from "@/lib/profile/inventory";
import {
  normName,
  normOrg,
  personKeys,
  seniorityFromRole,
  type Arena,
  type EmailStatus,
  type Seniority,
  type WarmType,
} from "@/lib/roster/normalize";

/**
 * A durable step. Under Inngest this is step.run (retried, checkpointed);
 * in tests and inline runs it just calls fn. Results must be JSON-safe.
 */
export type Step = <T>(name: string, fn: () => Promise<T>) => Promise<T>;
export const inlineStep: Step = (_name, fn) => fn();

export type Deps = {
  db: Db;
  search: SearchProvider;
  llm: Llm;
  fetchPage: (url: string) => Promise<Page>;
  /** Raw text (RSS feeds). */
  fetchText: (url: string) => Promise<string>;
  mx: MxChecker;
  hunterKey?: string;
  inventory: Inventory | null;
  step: Step;
  now: () => Date;
};

// ---------- runs ----------

export async function createRun(db: Db, kind: "firms" | "founders" | "opportunities", target: string | null, trigger: "manual" | "schedule") {
  const [run] = await db.insert(discoveryRuns).values({ kind, target, trigger }).returning({ id: discoveryRuns.id });
  return run.id;
}

export class RunLog {
  /** Counts for this RunLog's lifetime (what the pipeline code reads). */
  stats: RunStats = {};
  private unflushed: RunStats = {};
  private lines: string[] = [];
  constructor(
    private db: Db,
    private runId: string,
  ) {}

  add(line: string) {
    this.lines.push(line);
  }

  count(key: keyof RunStats, n = 1) {
    this.stats[key] = (this.stats[key] ?? 0) + n;
    this.unflushed[key] = (this.unflushed[key] ?? 0) + n;
  }

  /** Appends log lines and adds counts to the stored totals (runs can span several steps). */
  async flush(status?: "running" | "done" | "failed", error?: string) {
    const [row] = await this.db
      .select({ stats: discoveryRuns.stats })
      .from(discoveryRuns)
      .where(eq(discoveryRuns.id, this.runId))
      .limit(1);
    const total: RunStats = { ...(row?.stats ?? {}) };
    for (const [k, v] of Object.entries(this.unflushed) as [keyof RunStats, number][]) {
      total[k] = (total[k] ?? 0) + v;
    }
    await this.db
      .update(discoveryRuns)
      .set({
        log: sql`${discoveryRuns.log} || ${JSON.stringify(this.lines)}::jsonb`,
        stats: total,
        ...(status ? { status } : {}),
        ...(error ? { error } : {}),
        ...(status === "done" || status === "failed" ? { finishedAt: new Date() } : {}),
      })
      .where(eq(discoveryRuns.id, this.runId));
    this.lines = [];
    this.unflushed = {};
  }
}

// ---------- pages ----------

const PAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** fetchPage with a 7-day Postgres cache. */
export function cachedFetch(db: Db, fetchPage: (url: string) => Promise<Page>, now: () => Date = () => new Date()) {
  return async (url: string): Promise<Page> => {
    const [hit] = await db.select().from(pageCache).where(eq(pageCache.url, url)).limit(1);
    if (hit && now().getTime() - hit.fetchedAt.getTime() < PAGE_TTL_MS) {
      return { url: hit.url, title: hit.title, markdown: hit.markdown, text: hit.text, links: hit.links, emails: hit.emails };
    }
    const page = await fetchPage(url);
    const row = { title: page.title, markdown: page.markdown, text: page.text, links: page.links, emails: page.emails, fetchedAt: now() };
    await db.insert(pageCache).values({ url, ...row }).onConflictDoUpdate({ target: pageCache.url, set: row });
    return { ...page, url };
  };
}

// ---------- verification (the "verifier" stage, in code) ----------

function squash(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9@.]+/g, " ")
    .trim();
}

/** Does this text literally contain the phrase (ignoring case, accents, punctuation)? */
export function pageSays(pageText: string, phrase: string | null | undefined): boolean {
  if (!phrase) return false;
  const needle = squash(phrase);
  return needle.length > 0 && squash(pageText).includes(needle);
}

/** A name counts as on the page if its first and last tokens both appear. */
export function nameOnPage(pageText: string, name: string): boolean {
  const tokens = normName(name).split(" ").filter(Boolean);
  if (tokens.length === 0) return false;
  const hay = ` ${squash(pageText)} `;
  return [tokens[0], tokens[tokens.length - 1]].every((t) => hay.includes(` ${t} `));
}

export function sameSite(url: string, domain: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

/** LinkedIn URL from a search result, accepted only if the snippet names both person and org. */
export function acceptLinkedIn(
  result: { url: string; title: string; snippet: string },
  name: string,
  orgName: string,
): string | null {
  let u: URL;
  try {
    u = new URL(result.url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (!(host === "linkedin.com" || host.endsWith(".linkedin.com")) || !/^\/in\/[^/]+\/?$/.test(u.pathname)) return null;
  const hay = `${result.title} ${result.snippet}`;
  if (!nameOnPage(hay, name)) return null;
  const orgWords = normOrg(orgName).split(" ").filter((w) => w.length > 2);
  const firstWord = orgWords[0];
  if (!firstWord || !squash(hay).includes(firstWord)) return null;
  return `https://www.linkedin.com${u.pathname.replace(/\/$/, "")}`;
}

// ---------- saving ----------

export type FoundEmail = { address: string; status: EmailStatus; sourceUrl: string; verifierResult?: unknown };

export type FoundPerson = {
  name: string;
  arena: Arena;
  role: string | null;
  seniority: Seniority | null;
  linkedinUrl: string | null;
  warmType: WarmType | null;
  warmNote: string | null;
  hook: string | null;
  focus: string | null;
  city: string | null;
  sourceUrls: string[];
  emails: FoundEmail[];
};

const STATUS_RANK: Record<EmailStatus, number> = { verified: 0, found: 1, pattern: 2, unknown: 3 };

/**
 * Save one discovered person. Machine-found data only fills empty fields:
 * it never overwrites anything already known, whoever entered it.
 * Returns whether the person was new.
 */
export async function saveFoundPerson(
  db: Db,
  org: typeof organizations.$inferSelect,
  p: FoundPerson,
  now: Date,
): Promise<{ id: string; isNew: boolean; emailsAdded: FoundEmail[] }> {
  const keys = personKeys(p.name, { domain: org.domain, name: org.name });
  const [existing] = await db.select().from(people).where(inArray(people.dedupeKey, keys)).limit(1);

  let id: string;
  let isNew = false;
  if (!existing) {
    const [row] = await db
      .insert(people)
      .values({
        name: p.name,
        arena: p.arena,
        orgId: org.id,
        role: p.role,
        seniority: p.seniority ?? seniorityFromRole(p.role),
        city: p.city,
        linkedinUrl: p.linkedinUrl,
        warmType: p.warmType ?? "none",
        warmNote: p.warmNote,
        hook: p.hook,
        focus: p.focus,
        sourceUrls: mergeUrls([], p.sourceUrls),
        dedupeKey: keys[0],
      })
      .returning({ id: people.id });
    id = row.id;
    isNew = true;
  } else {
    id = existing.id;
    const fill: Partial<typeof people.$inferInsert> = {};
    if (!existing.role && p.role) fill.role = p.role;
    if (existing.seniority === "other") {
      const s = p.seniority ?? seniorityFromRole(p.role ?? existing.role);
      if (s !== "other") fill.seniority = s;
    }
    if (!existing.city && p.city) fill.city = p.city;
    if (!existing.linkedinUrl && p.linkedinUrl) fill.linkedinUrl = p.linkedinUrl;
    if (existing.warmType === "none" && p.warmType && p.warmType !== "none") {
      fill.warmType = p.warmType;
      if (!existing.warmNote) fill.warmNote = p.warmNote;
    }
    if (!existing.hook && p.hook) fill.hook = p.hook;
    if (!existing.focus && p.focus) fill.focus = p.focus;
    if (!existing.orgId) fill.orgId = org.id;
    const urls = mergeUrls(existing.sourceUrls, p.sourceUrls);
    if (urls.length !== existing.sourceUrls.length) fill.sourceUrls = urls;
    if (Object.keys(fill).length) await db.update(people).set(fill).where(eq(people.id, id));
  }

  const emailsAdded: FoundEmail[] = [];
  for (const e of p.emails) {
    // Rule 1: never store an address without a source.
    if (!e.sourceUrl) continue;
    const [have] = await db
      .select()
      .from(emails)
      .where(and(eq(emails.personId, id), eq(emails.address, e.address)))
      .limit(1);
    if (!have) {
      await db.insert(emails).values({
        personId: id,
        address: e.address,
        status: e.status,
        sourceUrl: e.sourceUrl,
        verifierResult: e.verifierResult ?? null,
        checkedAt: now,
      });
      emailsAdded.push(e);
    } else if (STATUS_RANK[e.status] < STATUS_RANK[have.status]) {
      // Better evidence (a page shows a guessed address): upgrade, never downgrade.
      await db
        .update(emails)
        .set({ status: e.status, sourceUrl: e.sourceUrl, checkedAt: now, verifierResult: e.verifierResult ?? have.verifierResult })
        .where(eq(emails.id, have.id));
      emailsAdded.push(e);
    }
  }
  return { id, isNew, emailsAdded };
}

/** Find or create an organisation; fills gaps only. */
export async function upsertOrg(
  db: Db,
  o: {
    name: string;
    type: "law_firm" | "legal_tech";
    website?: string | null;
    domain?: string | null;
    city?: string | null;
    tags?: string[];
  },
) {
  const nameKey = normOrg(o.name);
  let [org] = o.domain
    ? await db.select().from(organizations).where(eq(organizations.domain, o.domain)).limit(1)
    : [];
  if (!org) [org] = await db.select().from(organizations).where(eq(organizations.nameKey, nameKey)).limit(1);
  if (!org) {
    [org] = await db
      .insert(organizations)
      .values({
        name: o.name,
        nameKey,
        type: o.type,
        website: o.website ?? null,
        domain: o.domain ?? null,
        city: o.city ?? null,
        practiceTags: o.tags ?? [],
        country: "India",
      })
      .returning();
    return org;
  }
  const fill: Partial<typeof organizations.$inferInsert> = {};
  if (!org.website && o.website) fill.website = o.website;
  if (!org.domain && o.domain) fill.domain = o.domain;
  if (!org.city && o.city) fill.city = o.city;
  const newTags = (o.tags ?? []).filter((t) => !org.practiceTags.includes(t));
  if (newTags.length) fill.practiceTags = [...org.practiceTags, ...newTags];
  if (Object.keys(fill).length) [org] = await db.update(organizations).set(fill).where(eq(organizations.id, org.id)).returning();
  return org;
}

// ---------- config ----------

const SourcesSchema = z.object({
  opportunities: z.array(z.object({ name: z.string(), kind: z.enum(["rss", "page"]), url: z.string().url() })),
  keywords: z.object({ topic: z.array(z.string()), opportunity: z.array(z.string()) }),
  founders: z.object({ queries: z.array(z.string()) }),
});
export type SourcesConfig = z.infer<typeof SourcesSchema>;

const FirmsSchema = z.object({
  firms: z.array(z.object({ name: z.string(), website: z.string().url().optional(), boutique: z.boolean().optional() })),
});

async function readYaml(file: string) {
  return YAML.parse(await readFile(path.join(process.cwd(), "config", file), "utf8"));
}

export async function loadSources(): Promise<SourcesConfig> {
  return SourcesSchema.parse(await readYaml("sources.yml"));
}

export async function loadSuggestedFirms() {
  return FirmsSchema.parse(await readYaml("firms.yml")).firms;
}

/** Plain-language error text; Node's bare "fetch failed" gets its real cause. */
export function errorMessage(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  if (e.message === "fetch failed" && e.cause) {
    const c = e.cause as { code?: string; message?: string };
    const why =
      c.code === "ENOTFOUND" ? "the address doesn't exist or isn't reachable"
      : c.code === "ECONNREFUSED" ? "the server refused the connection"
      : c.code === "UND_ERR_CONNECT_TIMEOUT" || c.code === "ETIMEDOUT" ? "it took too long to answer"
      : (c.code ?? c.message ?? "network error");
    return `couldn't connect: ${why}`;
  }
  if (e.name === "TimeoutError") return "it took too long to answer";
  return e.message;
}
