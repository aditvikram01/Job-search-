"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { GmailError, GmailReconnectError } from "@/lib/integrations/gmail";
import { llmFromEnv, LlmNotConfiguredError } from "@/lib/integrations/llm";
import { DraftBlockedError, draftFor, type DraftResult } from "@/lib/outreach/drafts";
import { DraftRejectedError, type Kind } from "@/lib/outreach/writer";
import { errorMessage } from "@/lib/pipelines/common";
import { loadInventory } from "@/lib/profile/inventory";

export type DraftActionResult =
  | ({ ok: true } & DraftResult)
  | { ok: false; error: string; problems?: string[]; reconnect?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function makeDraft(personId: string, kind: Kind): Promise<DraftActionResult> {
  await requireUser();
  if (!UUID.test(personId) || (kind !== "first" && kind !== "follow_up")) return { ok: false, error: "That link isn't valid." };
  if (!process.env.OPENAI_API_KEY || !process.env.LLM_MODEL_DRAFT) {
    return { ok: false, error: "Add OPENAI_API_KEY and LLM_MODEL_DRAFT in Vercel first." };
  }
  const db = getDb();
  try {
    // Drafting is her own action, so it is never paused by the discovery budget.
    const result = await draftFor(
      { db, llm: llmFromEnv(db, process.env, { budgeted: false }), inventory: await loadInventory(db), now: () => new Date() },
      personId,
      kind,
    );
    revalidatePath("/roster");
    revalidatePath(`/roster/${personId}`);
    return { ok: true, ...result };
  } catch (e) {
    if (e instanceof DraftRejectedError) {
      return { ok: false, error: "The AI couldn't write an email that passed the checks, so no draft was made.", problems: e.problems };
    }
    if (e instanceof GmailReconnectError) return { ok: false, error: e.message, reconnect: true };
    if (e instanceof DraftBlockedError || e instanceof GmailError || e instanceof LlmNotConfiguredError) return { ok: false, error: e.message };
    return { ok: false, error: `Something went wrong: ${errorMessage(e)}` };
  }
}
