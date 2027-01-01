/**
 * Web search behind one interface (CLAUDE.md section 4). Free tiers first:
 * pick the provider with SEARCH_PROVIDER, key in SEARCH_API_KEY. Results are
 * cached in Postgres so re-runs cost nothing.
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { searchCache } from "@/lib/db/schema";
import { errorMessage } from "@/lib/pipelines/common";
import type { Fetcher } from "./extract";

export type SearchResult = { title: string; url: string; snippet: string };
export type SearchOptions = { limit?: number };

export interface SearchProvider {
  readonly name: string;
  search(query: string, opts?: SearchOptions): Promise<SearchResult[]>;
}

async function json(res: Response, provider: string) {
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? " (check SEARCH_API_KEY)" : res.status === 429 ? " (free quota used up for now)" : "";
    throw new Error(`${provider} search failed: HTTP ${res.status}${hint}`);
  }
  return res.json();
}

export function tavily(apiKey: string, fetcher: Fetcher = fetch): SearchProvider {
  return {
    name: "tavily",
    async search(query, opts = {}) {
      const data = await json(
        await fetcher("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ query, max_results: opts.limit ?? 8, search_depth: "basic" }),
          signal: AbortSignal.timeout(20_000),
        }),
        "Tavily",
      );
      return (data.results ?? []).map((r: { title?: string; url: string; content?: string }) => ({
        title: r.title ?? "",
        url: r.url,
        snippet: r.content ?? "",
      }));
    },
  };
}

export function brave(apiKey: string, fetcher: Fetcher = fetch): SearchProvider {
  return {
    name: "brave",
    async search(query, opts = {}) {
      const u = new URL("https://api.search.brave.com/res/v1/web/search");
      u.searchParams.set("q", query);
      u.searchParams.set("count", String(Math.min(opts.limit ?? 8, 20)));
      const data = await json(
        await fetcher(u.toString(), {
          headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
          signal: AbortSignal.timeout(20_000),
        }),
        "Brave",
      );
      return (data.web?.results ?? []).map((r: { title?: string; url: string; description?: string }) => ({
        title: r.title ?? "",
        url: r.url,
        snippet: (r.description ?? "").replace(/<[^>]+>/g, ""),
      }));
    },
  };
}

export function exa(apiKey: string, fetcher: Fetcher = fetch): SearchProvider {
  return {
    name: "exa",
    async search(query, opts = {}) {
      const data = await json(
        await fetcher("https://api.exa.ai/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({ query, numResults: opts.limit ?? 8, contents: { text: { maxCharacters: 600 } } }),
          signal: AbortSignal.timeout(20_000),
        }),
        "Exa",
      );
      return (data.results ?? []).map((r: { title?: string; url: string; text?: string }) => ({
        title: r.title ?? "",
        url: r.url,
        snippet: r.text ?? "",
      }));
    },
  };
}

/** The configured provider, or null when search isn't set up yet. */
export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): SearchProvider | null {
  const key = env.SEARCH_API_KEY?.trim();
  if (!key) return null;
  switch ((env.SEARCH_PROVIDER ?? "tavily").toLowerCase()) {
    case "brave":
      return brave(key);
    case "exa":
      return exa(key);
    case "tavily":
      return tavily(key);
    default:
      throw new Error(`Unknown SEARCH_PROVIDER "${env.SEARCH_PROVIDER}". Use tavily, brave or exa.`);
  }
}

const TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Wrap a provider with a Postgres cache (7 days). */
export function cached(provider: SearchProvider, db: Db, now: () => Date = () => new Date()): SearchProvider {
  return {
    name: provider.name,
    async search(query, opts = {}) {
      const key = createHash("sha256").update(`${provider.name}|${opts.limit ?? 8}|${query}`).digest("hex");
      const [hit] = await db.select().from(searchCache).where(eq(searchCache.key, key)).limit(1);
      if (hit && now().getTime() - hit.fetchedAt.getTime() < TTL_MS) return hit.results as SearchResult[];
      let results: SearchResult[];
      try {
        results = await provider.search(query, opts);
      } catch (e) {
        throw new Error(`Web search (${provider.name}) failed: ${errorMessage(e)}`);
      }
      await db
        .insert(searchCache)
        .values({ key, provider: provider.name, query, results, fetchedAt: now() })
        .onConflictDoUpdate({ target: searchCache.key, set: { results, fetchedAt: now() } });
      return results;
    },
  };
}
