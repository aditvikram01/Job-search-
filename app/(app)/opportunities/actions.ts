"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { llmFromEnv } from "@/lib/integrations/llm";
import { scoreOpportunities } from "@/lib/opportunities/fit";
import { errorMessage } from "@/lib/pipelines/common";
import { loadInventory } from "@/lib/profile/inventory";

export type ScoreResult = { ok: true; message: string } | { ok: false; error: string };

/** Score a handful now, inside the request (about 3 to 5 seconds each). */
export async function scoreNow(): Promise<ScoreResult> {
  await requireUser();
  if (!process.env.OPENAI_API_KEY || !process.env.LLM_MODEL_FAST) {
    return { ok: false, error: "Add OPENAI_API_KEY and LLM_MODEL_FAST in Vercel first." };
  }
  const db = getDb();
  try {
    const r = await scoreOpportunities({ db, llm: llmFromEnv(db), inventory: await loadInventory(db), now: () => new Date() }, 8);
    revalidatePath("/opportunities");
    if (r.message) return { ok: false, error: r.message };
    if (r.scored === 0 && r.failed > 0) return { ok: false, error: `Couldn't score: ${r.firstError}` };
    return {
      ok: true,
      message: `Scored ${r.scored}.${r.failed ? ` ${r.failed} couldn't be scored; try again later.` : ""}`,
    };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
