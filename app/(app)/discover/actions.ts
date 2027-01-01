"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { inngest, type RunRequested } from "@/inngest/client";
import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { discoveryRuns, organizations } from "@/lib/db/schema";
import { errorMessage, loadSuggestedFirms, upsertOrg } from "@/lib/pipelines/common";
import { backgroundJobsReady, createRuns, missingConfig, runUnit, unitsFor } from "@/lib/pipelines/run";
import { clean, domainFrom } from "@/lib/roster/normalize";

export type DiscoverResult = { ok: true; message: string } | { ok: false; error: string };

async function start(kind: RunRequested["kind"], orgIds?: string[]): Promise<DiscoverResult> {
  await requireUser();
  const missing = missingConfig();
  if (missing.length) return { ok: false, error: `Not set up yet: add ${missing.join(", ")} in Vercel.` };
  if (!backgroundJobsReady()) {
    return { ok: false, error: "Background jobs aren't connected yet: add the Inngest keys in Vercel (see README)." };
  }
  const db = getDb();
  const runs = await createRuns(db, kind, "manual", orgIds);
  if (runs.length === 0) return { ok: false, error: "No firms on the list yet. Add one first." };

  if (process.env.DISCOVERY_INLINE === "1") {
    // Local development only: runs in this request.
    for (const r of runs) for (const u of await unitsFor(r.kind, r.orgId)) await runUnit(r.runId, u);
  } else {
    try {
      await inngest.send(runs.map((r) => ({ name: "discovery/run.requested", data: r satisfies RunRequested })));
    } catch (e) {
      for (const r of runs) {
        await db.update(discoveryRuns).set({ status: "failed", error: errorMessage(e), finishedAt: new Date() }).where(eq(discoveryRuns.id, r.runId));
      }
      return { ok: false, error: `Couldn't start the background job: ${errorMessage(e)}` };
    }
  }
  revalidatePath("/discover");
  return {
    ok: true,
    message: runs.length === 1 ? "Started. Results appear below as they come in." : `Started ${runs.length} firms. Results appear below as they come in.`,
  };
}

export async function findAtFirm(orgId: string): Promise<DiscoverResult> {
  return start("firms", [orgId]);
}

export async function findAtAllFirms(): Promise<DiscoverResult> {
  return start("firms");
}

export async function findFounders(): Promise<DiscoverResult> {
  return start("founders");
}

export async function findOpportunities(): Promise<DiscoverResult> {
  return start("opportunities");
}

const FirmForm = z.object({
  name: z.string().trim().min(2, "Firm name is required.").max(200),
  website: z
    .string()
    .trim()
    .max(300)
    .transform((v) => clean(v))
    .refine((v) => !v || domainFrom(v), "That website doesn't look right. Example: https://trilegal.com"),
});

export async function addFirm(_prev: DiscoverResult | null, formData: FormData): Promise<DiscoverResult> {
  await requireUser();
  const parsed = FirmForm.safeParse({ name: formData.get("name") ?? "", website: formData.get("website") ?? "" });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { name, website } = parsed.data;
  const url = website ? (/^https?:\/\//i.test(website) ? website : `https://${website}`) : null;
  await upsertOrg(getDb(), { name, type: "law_firm", website: url, domain: domainFrom(url) });
  revalidatePath("/discover");
  return { ok: true, message: `${name} added.` };
}

export async function addSuggestedFirms(): Promise<void> {
  await requireUser();
  const db = getDb();
  for (const f of await loadSuggestedFirms()) {
    await upsertOrg(db, {
      name: f.name,
      type: "law_firm",
      website: f.website ?? null,
      domain: domainFrom(f.website),
      tags: f.boutique ? ["boutique"] : [],
    });
  }
  revalidatePath("/discover");
}

export async function removeFirmFromSearch(orgId: string): Promise<void> {
  await requireUser();
  // Keep the firm and its people; just stop searching it.
  await getDb().update(organizations).set({ type: "other" }).where(eq(organizations.id, orgId));
  revalidatePath("/discover");
}
