"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { organizations, people, settings } from "@/lib/db/schema";
import { buildInventory, INVENTORY_KEY, matchWarm, parseInventoryIds } from "@/lib/profile/inventory";
import { createSheetToken, deleteSheetToken, getSheetToken } from "@/lib/sheet/link";

export type SettingsResult = { ok: true; message: string } | { ok: false; error: string };

export async function saveInventory(_prev: SettingsResult | null, formData: FormData): Promise<SettingsResult> {
  const { email } = await requireUser();
  const markdown = String(formData.get("markdown") ?? "").trim();
  if (markdown.length < 50) return { ok: false, error: "That looks too short to be the inventory." };
  if (markdown.length > 100_000) return { ok: false, error: "That's over 100,000 characters. Trim it down." };
  const inv = buildInventory(markdown, "database");
  const db = getDb();
  const [current] = await db.select().from(settings).where(eq(settings.key, INVENTORY_KEY)).limit(1);
  const prev = current?.value as { markdown?: string; history?: { markdown: string; savedAt: string; savedBy: string }[] } | undefined;
  // Keep the last 10 versions so an edit can be undone by hand.
  const history = [
    ...(prev?.markdown ? [{ markdown: prev.markdown, savedAt: String(current?.updatedAt?.toISOString()), savedBy: "" }] : []),
    ...(prev?.history ?? []),
  ].slice(0, 10);
  const value = { markdown, history, savedBy: email };
  await db.insert(settings).values({ key: INVENTORY_KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  revalidatePath("/settings");
  return {
    ok: true,
    message: `Saved. ${inv.workedWith.length} people she has worked with${
      inv.workedWith.length ? ` (${inv.workedWith.map((w) => w.name).join(", ")})` : ""
    }; ${parseInventoryIds(markdown).size} experience items; alumni signals: ${inv.alumniSignals.join(", ")}.${
      inv.workedWith.length === 0 || parseInventoryIds(markdown).size === 0
        ? " Something looks missing: paste the raw text of the file, not a formatted preview."
        : ""
    }`,
  };
}

/** Mark people already on the list who appear in her worked-with table. */
export async function applyWarmLeads(): Promise<SettingsResult> {
  await requireUser();
  const db = getDb();
  const [row] = await db.select().from(settings).where(eq(settings.key, INVENTORY_KEY)).limit(1);
  const md = (row?.value as { markdown?: string } | undefined)?.markdown;
  if (!md) return { ok: false, error: "Save the inventory first." };
  const inv = buildInventory(md, "database");
  const rows = await db
    .select({ id: people.id, name: people.name, org: organizations.name })
    .from(people)
    .leftJoin(organizations, eq(people.orgId, organizations.id))
    .where(eq(people.warmType, "none"));
  let marked = 0;
  for (const p of rows) {
    const m = matchWarm(inv, { name: p.name, orgName: p.org });
    if (m?.warmType === "worked_with") {
      await db
        .update(people)
        .set({ warmType: "worked_with", warmNote: m.note })
        .where(and(eq(people.id, p.id), eq(people.warmType, "none")));
      marked++;
    }
  }
  revalidatePath("/roster");
  return { ok: true, message: marked ? `Marked ${marked} as warm leads.` : "No one new to mark." };
}

export async function enableSheetLink(): Promise<SettingsResult> {
  await requireUser();
  const db = getDb();
  const had = await getSheetToken(db);
  await createSheetToken(db);
  revalidatePath("/settings");
  return { ok: true, message: had ? "Link reset. The old link no longer works." : "Link turned on." };
}

export async function disableSheetLink(): Promise<SettingsResult> {
  await requireUser();
  await deleteSheetToken(getDb());
  revalidatePath("/settings");
  return { ok: true, message: "Link turned off." };
}
