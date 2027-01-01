/**
 * How close a person's work is to her past projects (CLAUDE.md section 15,
 * decision 3: adjacency ranks first). 1 to 5 in half steps, one sentence,
 * and the inventory items it rests on. Code has the last word on limits.
 */
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/lib/db";
import { organizations, pageCache, people } from "@/lib/db/schema";
import { BudgetExceededError, LlmNotConfiguredError, type Llm } from "@/lib/integrations/llm";
import { inventoryHash } from "@/lib/opportunities/fit";
import { errorMessage } from "@/lib/pipelines/common";
import { parseInventoryIds, type Inventory } from "@/lib/profile/inventory";
import { prompt } from "@/lib/prompts";

export const MatchAnswer = z.object({
  score: z.number(),
  reason: z.string(),
  inventoryRefs: z.array(z.string()),
});
export type MatchAnswer = z.infer<typeof MatchAnswer>;

export type Match = { score: number; reason: string; refs: string[] };

/**
 * Limits: clamp to 1..5 in half steps; drop unknown IDs; with no real
 * project behind it, a score can't exceed 2.5 (adjacency needs a project).
 */
export function finaliseMatch(answer: MatchAnswer, knownIds: Set<string>): Match {
  const refs = [...new Set(answer.inventoryRefs.map((r) => r.trim().toUpperCase()))].filter((r) => knownIds.has(r));
  let score = Math.round(Math.min(5, Math.max(1, Number.isFinite(answer.score) ? answer.score : 1)) * 2) / 2;
  if (refs.length === 0) score = Math.min(score, 2.5);
  return { score, reason: answer.reason.trim(), refs };
}

export function matchBand(score: number): { label: string; tone: "great" | "good" | "maybe" | "skip" } {
  if (score >= 4.5) return { label: "Very close to her work", tone: "great" };
  if (score >= 3.5) return { label: "Close to her work", tone: "good" };
  if (score >= 2.5) return { label: "Some overlap", tone: "maybe" };
  return { label: "Far from her work", tone: "skip" };
}

const stale = (hash: string) =>
  or(isNull(people.matchScoredAt), isNull(people.matchInventoryHash), ne(people.matchInventoryHash, hash));

export async function countUnmatched(db: Db, inv: Inventory | null): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(people)
    .where(and(ne(people.stage, "do_not_contact"), stale(inv ? inventoryHash(inv) : "")));
  return row?.n ?? 0;
}

function describe(p: typeof people.$inferSelect, orgName: string | null, pageText: string | null): string {
  return [
    `Name: ${p.name}`,
    p.role && `Role: ${p.role}`,
    orgName && `Organisation: ${orgName}`,
    p.focus && `Team / focus: ${p.focus}`,
    p.hook && `Known work: ${p.hook}`,
    p.notes && `Notes: ${p.notes}`,
    pageText && `\nPublic profile text:\n${pageText.slice(0, 6000)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Score up to `limit` people who have no score, or one from an older inventory. */
export async function matchPeople(
  deps: { db: Db; llm: Llm; inventory: Inventory | null; now: () => Date },
  limit = 10,
  onlyIds?: string[],
): Promise<{ scored: number; failed: number; message?: string; firstError?: string }> {
  const { db, llm, inventory } = deps;
  if (!inventory) return { scored: 0, failed: 0, message: "Paste her inventory in Settings first: closeness is judged against it." };
  const hash = inventoryHash(inventory);
  const ids = parseInventoryIds(inventory.markdown);
  const system = await prompt("match-scorer");

  const rows = await db
    .select({ person: people, orgName: organizations.name })
    .from(people)
    .leftJoin(organizations, eq(people.orgId, organizations.id))
    .where(and(ne(people.stage, "do_not_contact"), stale(hash), onlyIds ? inArray(people.id, onlyIds) : undefined))
    .orderBy(sql`case when ${people.warmType} <> 'none' then 0 else 1 end`, desc(people.createdAt))
    .limit(limit);

  let scored = 0;
  let failed = 0;
  let firstError: string | undefined;
  for (const { person, orgName } of rows) {
    // The richest public text we already fetched: a profile page over a team page.
    const urls = [...person.sourceUrls].reverse();
    const pages = urls.length ? await db.select({ url: pageCache.url, text: pageCache.text }).from(pageCache).where(inArray(pageCache.url, urls)) : [];
    const page = urls.map((u) => pages.find((pg) => pg.url === u)).find(Boolean);
    try {
      const answer = await llm.object({
        tier: "fast",
        task: "match-scorer",
        system,
        prompt: `PERSON\n${describe(person, orgName, page?.text ?? null)}\n\nHER INVENTORY\n${inventory.markdown}`,
        schema: MatchAnswer,
      });
      const m = finaliseMatch(answer, ids);
      await db
        .update(people)
        .set({ matchScore: m.score, matchReason: m.reason, matchRefs: m.refs, matchInventoryHash: hash, matchScoredAt: deps.now() })
        .where(eq(people.id, person.id));
      scored++;
    } catch (e) {
      failed++;
      firstError ??= errorMessage(e);
      if (e instanceof BudgetExceededError || e instanceof LlmNotConfiguredError) break;
      if (scored === 0 && failed >= 2) break;
    }
  }
  return { scored, failed, firstError };
}
