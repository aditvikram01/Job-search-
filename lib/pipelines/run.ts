/**
 * Runs a discovery job: builds real dependencies from env, executes one unit
 * of work and records the outcome on the run row. Called from Inngest steps,
 * or inline when DISCOVERY_INLINE=1 (local development only).
 */
import { eq } from "drizzle-orm";
import { getDb, type Db } from "@/lib/db";
import { discoveryRuns, organizations } from "@/lib/db/schema";
import { hasMx } from "@/lib/integrations/email-finder";
import { fetchPage, fetchViaJina, isBlockedHost, USER_AGENT } from "@/lib/integrations/extract";
import { llmFromEnv } from "@/lib/integrations/llm";
import { cached, providerFromEnv } from "@/lib/integrations/search";
import { loadInventory } from "@/lib/profile/inventory";
import { cachedFetch, createRun, errorMessage, inlineStep, loadSources, RunLog, type Deps, type SourcesConfig } from "./common";
import { discoverFirm } from "./discover-firms";
import { discoverFounders } from "./discover-founders";
import { archivePastDeadlines, discoverOpportunities } from "./discover-opps";
import { scoreOpportunities } from "@/lib/opportunities/fit";
import { matchPeople } from "@/lib/people/match";

export class NotConfiguredError extends Error {}

/** What's missing before discovery can run, in plain words. Empty = ready. */
export function missingConfig(env: NodeJS.ProcessEnv = process.env): string[] {
  const missing: string[] = [];
  if (!env.SEARCH_API_KEY) missing.push("a web search key (SEARCH_API_KEY, free Tavily, Brave or Exa account)");
  if (!env.OPENAI_API_KEY) missing.push("an OpenAI key (OPENAI_API_KEY)");
  if (!env.LLM_MODEL_FAST) missing.push("a model name for reading pages (LLM_MODEL_FAST)");
  return missing;
}

/** Inngest keys, a local Inngest dev server, or inline mode for development. */
export function backgroundJobsReady(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.INNGEST_EVENT_KEY || env.INNGEST_DEV || env.DISCOVERY_INLINE === "1");
}

export async function buildDeps(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<Deps> {
  const missing = missingConfig(env);
  if (missing.length) throw new NotConfiguredError(`Discovery needs ${missing.join(", ")}.`);
  const provider = providerFromEnv(env)!;
  const jinaKey = env.JINA_API_KEY;
  const fetchWithFallback = async (url: string) => {
    const page = await fetchPage(url);
    // Script-rendered pages come back nearly empty; the reader can render them.
    if (jinaKey && page.text.length < 300) return fetchViaJina(url, jinaKey).catch(() => page);
    return page;
  };
  return {
    db,
    search: cached(provider, db),
    llm: llmFromEnv(db, env),
    fetchPage: cachedFetch(db, fetchWithFallback),
    fetchText: async (url) => {
      if (isBlockedHost(url)) throw new Error("LinkedIn is never fetched.");
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    },
    mx: hasMx,
    hunterKey: env.HUNTER_API_KEY || undefined,
    inventory: await loadInventory(db),
    step: inlineStep,
    now: () => new Date(),
  };
}

export type RunUnit =
  | { kind: "firm"; orgId: string }
  | { kind: "founders" }
  | { kind: "opportunity-source"; sourceIndex: number }
  | { kind: "score" }
  | { kind: "match" }
  | { kind: "finish" };

/** One unit of a run. Never throws: failures are recorded on the run. */
export async function runUnit(runId: string, unit: RunUnit, deps?: Deps): Promise<"ok" | "failed"> {
  const db = deps?.db ?? getDb();
  const log = new RunLog(db, runId);
  try {
    if (unit.kind === "finish") {
      const archived = await archivePastDeadlines({ db, now: () => new Date() });
      if (archived) {
        log.count("archived", archived);
        log.add(`Archived ${archived} ${archived === 1 ? "opportunity" : "opportunities"} whose deadline has passed.`);
      }
      const [run] = await db.select({ status: discoveryRuns.status }).from(discoveryRuns).where(eq(discoveryRuns.id, runId));
      await log.flush(run?.status === "failed" ? "failed" : "done");
      return "ok";
    }
    await db.update(discoveryRuns).set({ status: "running" }).where(eq(discoveryRuns.id, runId));
    const d = deps ?? (await buildDeps(db));
    if (unit.kind === "firm") await discoverFirm(d, unit.orgId, log);
    if (unit.kind === "founders") await discoverFounders(d, log);
    if (unit.kind === "score") {
      const r = await scoreOpportunities(d, 15);
      log.add(
        r.message ??
          `Scored ${r.scored} ${r.scored === 1 ? "opportunity" : "opportunities"} for fit${r.failed ? ` (${r.failed} couldn't be scored: ${r.firstError})` : ""}.`,
      );
    }
    if (unit.kind === "match") {
      const r = await matchPeople(d, 10);
      log.add(
        r.message ??
          `Ranked ${r.scored} ${r.scored === 1 ? "person" : "people"} by how close their work is to hers${r.failed ? ` (${r.failed} couldn't be ranked: ${r.firstError})` : ""}.`,
      );
    }
    if (unit.kind === "opportunity-source") {
      const cfg = await loadSources();
      const one: SourcesConfig = { ...cfg, opportunities: [cfg.opportunities[unit.sourceIndex]].filter(Boolean) };
      await discoverOpportunities(d, log, one);
    }
    await log.flush();
    return "ok";
  } catch (e) {
    log.add(`Stopped: ${errorMessage(e)}`);
    await log.flush("failed", errorMessage(e));
    return "failed";
  }
}

/** The units a run of this kind is made of. */
export async function unitsFor(kind: "firms" | "founders" | "opportunities", orgId?: string): Promise<RunUnit[]> {
  if (kind === "firms") return [{ kind: "firm", orgId: orgId! }, { kind: "match" }, { kind: "finish" }];
  if (kind === "founders") return [{ kind: "founders" }, { kind: "match" }, { kind: "finish" }];
  const cfg = await loadSources();
  return [
    ...cfg.opportunities.map((_, i) => ({ kind: "opportunity-source" as const, sourceIndex: i })),
    { kind: "score" },
    { kind: "finish" },
  ];
}

/** Create the run rows for a request: one per firm, so each shows its own result. */
export async function createRuns(
  db: Db,
  kind: "firms" | "founders" | "opportunities",
  trigger: "manual" | "schedule",
  orgIds?: string[],
): Promise<{ runId: string; kind: typeof kind; orgId?: string }[]> {
  if (kind !== "firms") return [{ runId: await createRun(db, kind, null, trigger), kind }];
  const ids =
    orgIds ??
    (await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.type, "law_firm"))).map((o) => o.id);
  const out = [];
  for (const id of ids) {
    const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, id));
    if (org) out.push({ runId: await createRun(db, "firms", org.name, trigger), kind, orgId: id });
  }
  return out;
}
