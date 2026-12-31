/**
 * Structured LLM calls (CLAUDE.md section 9): every stage returns typed JSON
 * validated by a zod schema. Provider and models come from env, never code.
 * Usage is recorded per day/model/task; when LLM prices are configured, the
 * monthly budget pauses discovery once it is spent.
 */
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output, type LanguageModel } from "ai";
import { gte, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "@/lib/db";
import { llmUsage } from "@/lib/db/schema";

export type Tier = "fast" | "draft";

export type LlmRequest<T> = {
  tier: Tier;
  task: string; // "scout", "enricher", ... for the usage table
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
};

export interface Llm {
  object<T>(req: LlmRequest<T>): Promise<T>;
}

export class BudgetExceededError extends Error {}
export class LlmNotConfiguredError extends Error {}

function modelFromEnv(tier: Tier, env: NodeJS.ProcessEnv): { model: LanguageModel; id: string } {
  const provider = (env.LLM_PROVIDER ?? "openai").toLowerCase();
  const id = (tier === "draft" ? env.LLM_MODEL_DRAFT : env.LLM_MODEL_FAST)?.trim();
  if (!id) {
    throw new LlmNotConfiguredError(
      `Set ${tier === "draft" ? "LLM_MODEL_DRAFT" : "LLM_MODEL_FAST"} to a model name from your provider.`,
    );
  }
  if (provider !== "openai") {
    throw new LlmNotConfiguredError(
      `LLM_PROVIDER=${provider} needs its @ai-sdk package installed and wired in lib/integrations/llm.ts. Only openai is set up.`,
    );
  }
  if (!env.OPENAI_API_KEY) throw new LlmNotConfiguredError("Set OPENAI_API_KEY.");
  return { model: createOpenAI({ apiKey: env.OPENAI_API_KEY })(id), id };
}

/** Month-to-date tokens, and spend in USD when prices are configured. */
export async function monthSpendUsd(db: Db, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  const pin = Number(env.LLM_PRICE_INPUT_PER_MTOK);
  const pout = Number(env.LLM_PRICE_OUTPUT_PER_MTOK);
  const monthStart = `${now.toISOString().slice(0, 7)}-01`;
  const [row] = await db
    .select({
      input: sql<string>`coalesce(sum(${llmUsage.inputTokens}), 0)`,
      output: sql<string>`coalesce(sum(${llmUsage.outputTokens}), 0)`,
      calls: sql<string>`coalesce(sum(${llmUsage.calls}), 0)`,
    })
    .from(llmUsage)
    .where(gte(llmUsage.day, monthStart));
  const input = Number(row?.input ?? 0);
  const output = Number(row?.output ?? 0);
  const usd = pin > 0 && pout > 0 ? (input * pin + output * pout) / 1_000_000 : null;
  return { input, output, calls: Number(row?.calls ?? 0), usd };
}

async function recordUsage(db: Db, model: string, task: string, input: number, output: number, now: Date) {
  const day = now.toISOString().slice(0, 10);
  await db
    .insert(llmUsage)
    .values({ day, model, task, inputTokens: input, outputTokens: output, calls: 1 })
    .onConflictDoUpdate({
      target: [llmUsage.day, llmUsage.model, llmUsage.task],
      set: {
        inputTokens: sql`${llmUsage.inputTokens} + ${input}`,
        outputTokens: sql`${llmUsage.outputTokens} + ${output}`,
        calls: sql`${llmUsage.calls} + 1`,
      },
    });
}

/** The real client. Pass budgeted: false for replies, which are never paused. */
export function llmFromEnv(db: Db, env: NodeJS.ProcessEnv = process.env, opts = { budgeted: true }): Llm {
  return {
    async object<T>(req: LlmRequest<T>): Promise<T> {
      const { model, id } = modelFromEnv(req.tier, env);
      if (opts.budgeted) {
        const budget = Number(env.LLM_MONTHLY_BUDGET_USD);
        const spend = await monthSpendUsd(db, env);
        if (budget > 0 && spend.usd !== null && spend.usd >= budget) {
          throw new BudgetExceededError(
            `This month's AI budget ($${budget}) is used up ($${spend.usd.toFixed(2)}). Discovery is paused until next month or until you raise LLM_MONTHLY_BUDGET_USD.`,
          );
        }
      }
      const result = await generateText({
        model,
        system: req.system,
        prompt: req.prompt,
        output: Output.object({ schema: req.schema }),
      });
      await recordUsage(db, id, req.task, result.usage.inputTokens ?? 0, result.usage.outputTokens ?? 0, new Date());
      return result.output as T;
    },
  };
}
