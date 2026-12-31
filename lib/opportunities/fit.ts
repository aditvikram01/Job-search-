/**
 * Strict fit score for an opportunity (backlog item from the job-hunt
 * research, CLAUDE.md section 9): 1 to 5 in half steps, the reason, the
 * biggest gap, and the inventory items it rests on. Code, not the model,
 * has the last word on the limits below.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/lib/db";
import { opportunities, pageCache } from "@/lib/db/schema";
import { BudgetExceededError, LlmNotConfiguredError, type Llm } from "@/lib/integrations/llm";
import { errorMessage } from "@/lib/pipelines/common";
import { parseInventoryIds, type Inventory } from "@/lib/profile/inventory";
import { prompt } from "@/lib/prompts";
import { OPPORTUNITY_TYPE_LABELS } from "@/lib/roster/normalize";

export const FitAnswer = z.object({
  score: z.number(),
  reason: z.string(),
  biggestGap: z.string(),
  eligible: z.enum(["yes", "no", "unclear"]),
  eligibility: z.string(),
  inventoryRefs: z.array(z.string()),
});
export type FitAnswer = z.infer<typeof FitAnswer>;

export type Fit = { score: number; reason: string; gap: string; refs: string[] };

export type Band = { label: string; tone: "great" | "good" | "maybe" | "skip" };

/** What to do with a score, in her words (from the playbook's bands). */
export function fitBand(score: number): Band {
  if (score >= 4.5) return { label: "Apply now", tone: "great" };
  if (score >= 4) return { label: "Apply this week", tone: "good" };
  if (score >= 3) return { label: "Only with a good reason", tone: "maybe" };
  return { label: "Skip", tone: "skip" };
}

/**
 * Apply the code-side limits to the model's answer:
 * - clamp to 1..5 and round to the nearest half;
 * - drop inventory IDs that don't exist;
 * - a score above 3 must rest on at least one real inventory item;
 * - not eligible caps the score at 1.5; unclear eligibility caps it at 4.
 */
export function finaliseFit(answer: FitAnswer, knownIds: Set<string>): Fit {
  const refs = [...new Set(answer.inventoryRefs.map((r) => r.trim().toUpperCase()))].filter((r) => knownIds.has(r));
  let score = Math.round(Math.min(5, Math.max(1, Number.isFinite(answer.score) ? answer.score : 1)) * 2) / 2;
  if (refs.length === 0) score = Math.min(score, 3);
  if (answer.eligible === "no") score = Math.min(score, 1.5);
  if (answer.eligible === "unclear") score = Math.min(score, 4);
  const eligibility = answer.eligibility.trim();
  const gap = [eligibility, answer.biggestGap.trim()].filter(Boolean).join(" ");
  return { score, reason: answer.reason.trim(), gap: gap || "Check the listing yourself before applying.", refs };
}

export function inventoryHash(inv: Inventory): string {
  return createHash("sha256").update(inv.markdown).digest("hex").slice(0, 16);
}

type Opp = typeof opportunities.$inferSelect;

function describe(o: Opp, pageText: string | null): string {
  return [
    `Title: ${o.title}`,
    o.orgName && `Organisation: ${o.orgName}`,
    `Type: ${OPPORTUNITY_TYPE_LABELS[o.type]}`,
    o.location && `Location: ${o.location}`,
    `Deadline: ${o.deadline ?? o.deadlineText ?? "not stated"}`,
    o.note && `Summary: ${o.note}`,
    o.url && `Link: ${o.url}`,
    pageText && `\nListing text:\n${pageText.slice(0, 8000)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Opportunities that have no score, or were scored against an older inventory. */
export async function unscored(db: Db, hash: string, limit: number) {
  return db
    .select()
    .from(opportunities)
    .where(
      and(
        eq(opportunities.archived, false),
        or(isNull(opportunities.fitScoredAt), isNull(opportunities.fitInventoryHash), ne(opportunities.fitInventoryHash, hash)),
      ),
    )
    .orderBy(sql`${opportunities.deadline} asc nulls last`, desc(opportunities.firstSeenAt), asc(opportunities.title))
    .limit(limit);
}

export async function countUnscored(db: Db, inv: Inventory | null): Promise<number> {
  const hash = inv ? inventoryHash(inv) : "";
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.archived, false),
        or(isNull(opportunities.fitScoredAt), isNull(opportunities.fitInventoryHash), ne(opportunities.fitInventoryHash, hash)),
      ),
    );
  return row?.n ?? 0;
}

/** Score up to `limit` opportunities. Returns how many were scored. */
export async function scoreOpportunities(
  deps: { db: Db; llm: Llm; inventory: Inventory | null; now: () => Date },
  limit = 10,
): Promise<{ scored: number; failed: number; message?: string; firstError?: string }> {
  const { db, llm, inventory } = deps;
  if (!inventory) return { scored: 0, failed: 0, message: "Paste her inventory in Settings first: scores are judged against it." };
  const hash = inventoryHash(inventory);
  const ids = parseInventoryIds(inventory.markdown);
  const system = await prompt("fit-scorer");
  let scored = 0;
  let failed = 0;
  let firstError: string | undefined;
  for (const o of await unscored(db, hash, limit)) {
    const [page] = o.url ? await db.select({ text: pageCache.text }).from(pageCache).where(eq(pageCache.url, o.url)).limit(1) : [];
    try {
      const answer = await llm.object({
        tier: "fast",
        task: "fit-scorer",
        system,
        prompt: `OPPORTUNITY\n${describe(o, page?.text ?? null)}\n\nHER INVENTORY\n${inventory.markdown}`,
        schema: FitAnswer,
      });
      const fit = finaliseFit(answer, ids);
      await db
        .update(opportunities)
        .set({
          fitScore: fit.score,
          fitReason: fit.reason,
          fitGap: fit.gap,
          fitRefs: fit.refs,
          fitInventoryHash: hash,
          fitScoredAt: deps.now(),
        })
        .where(eq(opportunities.id, o.id));
      scored++;
    } catch (e) {
      failed++;
      firstError ??= errorMessage(e);
      // The budget or a missing setting affects every call: stop at once.
      if (e instanceof BudgetExceededError || e instanceof LlmNotConfiguredError) break;
      // Two failures and no successes: the service is likely down; don't burn the rest.
      if (scored === 0 && failed >= 2) break;
    }
  }
  return { scored, failed, firstError };
}
