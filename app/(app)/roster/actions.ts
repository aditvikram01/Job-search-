"use server";

import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { emails, opportunities, organizations, people, type FieldConflict } from "@/lib/db/schema";
import { runImport, type ImportReport } from "@/lib/excel/import";
import { llmFromEnv } from "@/lib/integrations/llm";
import { matchPeople } from "@/lib/people/match";
import { loadInventory } from "@/lib/profile/inventory";
import { parseWorkbook } from "@/lib/excel/parse";
import {
  ARENAS,
  clean,
  EMAIL_STATUSES,
  normOrg,
  parseEmails,
  personKeys,
  SENIORITIES,
  STAGES,
  WARM_TYPES,
} from "@/lib/roster/normalize";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };
export type ImportResult = { ok: true; report: ImportReport } | { ok: false; error: string };

const MAX_UPLOAD = 4 * 1024 * 1024;

async function readUpload(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose an Excel file first.");
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Only .xlsx files work. In Excel, use Save As → Excel Workbook.");
  if (file.size > MAX_UPLOAD) throw new Error("That file is over 4 MB. Remove images or extra sheets and try again.");
  try {
    return { parsed: await parseWorkbook(await file.arrayBuffer(), file.name), name: file.name };
  } catch {
    throw new Error("Couldn't read that file. Is it a normal Excel workbook (not password-protected)?");
  }
}

async function doImport(formData: FormData, dryRun: boolean): Promise<ImportResult> {
  await requireUser();
  try {
    const { parsed, name } = await readUpload(formData);
    const report = await runImport(getDb(), parsed, { dryRun, source: name });
    if (!dryRun) {
      revalidatePath("/roster");
      revalidatePath("/opportunities");
    }
    return { ok: true, report };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Import failed." };
  }
}

export async function previewImport(formData: FormData): Promise<ImportResult> {
  return doImport(formData, true);
}

export async function applyImport(formData: FormData): Promise<ImportResult> {
  return doImport(formData, false);
}

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => clean(v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

const PersonForm = z.object({
  name: z.string().trim().min(1, "Name is required.").max(200),
  arena: z.enum(ARENAS),
  orgName: optionalText(200),
  role: optionalText(200),
  seniority: z.enum(SENIORITIES),
  city: optionalText(100),
  linkedinUrl: optionalText(500).refine((v) => !v || /^https?:\/\/\S+$/i.test(v), "LinkedIn must be a full link starting with https://"),
  warmType: z.enum(WARM_TYPES),
  warmNote: optionalText(1000),
  hook: optionalText(2000),
  focus: optionalText(500),
  stage: z.enum(STAGES),
  notes: optionalText(5000),
});
type PersonFormValues = z.infer<typeof PersonForm>;

// Fields that live on `people` and count as human edits when changed here.
const EDIT_FIELDS = [
  "name",
  "role",
  "seniority",
  "city",
  "linkedinUrl",
  "warmType",
  "warmNote",
  "hook",
  "focus",
  "stage",
  "notes",
] as const;

function formValues(formData: FormData) {
  const raw = Object.fromEntries(
    [...formData.entries()].filter(([, v]) => typeof v === "string"),
  ) as Record<string, string>;
  return PersonForm.safeParse(raw);
}

async function resolveOrgByName(name: string | null, arena: PersonFormValues["arena"]) {
  if (!name) return null;
  const db = getDb();
  const nameKey = normOrg(name);
  const [found] = await db.select().from(organizations).where(eq(organizations.nameKey, nameKey)).limit(1);
  if (found) return found;
  const [created] = await db
    .insert(organizations)
    .values({ name, nameKey, type: arena === "legal_tech" ? "legal_tech" : "law_firm", country: "India" })
    .returning();
  return created;
}

async function keyTaken(key: string, exceptId?: string) {
  const db = getDb();
  const [hit] = await db
    .select({ id: people.id })
    .from(people)
    .where(exceptId ? and(eq(people.dedupeKey, key), ne(people.id, exceptId)) : eq(people.dedupeKey, key))
    .limit(1);
  return Boolean(hit);
}

export async function createPerson(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await requireUser();
  const parsed = formValues(formData);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const v = parsed.data;
  const org = await resolveOrgByName(v.orgName, v.arena);
  const dedupeKey = personKeys(v.name, { domain: org?.domain, name: org?.name })[0];
  if (await keyTaken(dedupeKey)) {
    return { ok: false, error: `${v.name}${org ? ` at ${org.name}` : ""} is already on the list.` };
  }
  const [created] = await getDb()
    .insert(people)
    .values({
      name: v.name,
      arena: v.arena,
      orgId: org?.id ?? null,
      role: v.role,
      seniority: v.seniority,
      city: v.city,
      linkedinUrl: v.linkedinUrl,
      warmType: v.warmType,
      warmNote: v.warmNote,
      hook: v.hook,
      focus: v.focus,
      stage: v.stage,
      notes: v.notes,
      dedupeKey,
      // Everything typed here is hers: imports must never overwrite it.
      humanEditedFields: EDIT_FIELDS.filter((f) => v[f] != null),
    })
    .returning({ id: people.id });

  const address = parseEmails(formData.get("email")?.toString())[0];
  if (address) {
    await getDb().insert(emails).values({
      personId: created.id,
      address,
      status: "unknown",
      sourceUrl: "Added by hand",
    });
  }
  revalidatePath("/roster");
  redirect(`/roster/${created.id}`);
}

export async function updatePerson(
  id: string,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requireUser();
  const parsed = formValues(formData);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const v = parsed.data;
  const db = getDb();
  const [current] = await db.select().from(people).where(eq(people.id, id)).limit(1);
  if (!current) return { ok: false, error: "This contact no longer exists." };

  const set: Partial<typeof people.$inferInsert> = {};
  const edited = new Set(current.humanEditedFields);
  for (const f of EDIT_FIELDS) {
    if ((current[f] ?? null) !== (v[f] ?? null)) {
      (set as Record<string, unknown>)[f] = v[f];
      edited.add(f);
    }
  }

  // Firm change, or a name change, moves the dedupe key.
  const [currentOrg] = current.orgId
    ? await db.select().from(organizations).where(eq(organizations.id, current.orgId)).limit(1)
    : [];
  let org: typeof organizations.$inferSelect | null = currentOrg ?? null;
  if ((v.orgName ?? "") !== (currentOrg?.name ?? "")) {
    org = await resolveOrgByName(v.orgName, v.arena);
    set.orgId = org?.id ?? null;
    edited.add("org");
  }
  if (set.name !== undefined || set.orgId !== undefined) {
    const key = personKeys(v.name, { domain: org?.domain, name: org?.name })[0];
    if (await keyTaken(key, id)) {
      return { ok: false, error: `${v.name}${org ? ` at ${org.name}` : ""} is already on the list.` };
    }
    set.dedupeKey = key;
  }
  if (v.arena !== current.arena) set.arena = v.arena;

  if (Object.keys(set).length === 0) return { ok: true, message: "No changes." };

  // Editing a field settles any open conflict on it.
  set.conflicts = current.conflicts.filter((c) => !(c.field in set));
  set.humanEditedFields = [...edited];
  await db.update(people).set(set).where(eq(people.id, id));
  revalidatePath("/roster");
  revalidatePath(`/roster/${id}`);
  return { ok: true, message: "Saved." };
}

const CONFLICT_FIELDS = new Set<string>([
  "role",
  "city",
  "linkedinUrl",
  "warmNote",
  "hook",
  "focus",
  "notes",
  "seniority",
  "warmType",
]);

export async function resolveConflict(personId: string, index: number, choice: "keep" | "use") {
  await requireUser();
  const db = getDb();
  const [p] = await db.select().from(people).where(eq(people.id, personId)).limit(1);
  const conflict: FieldConflict | undefined = p?.conflicts[index];
  if (!p || !conflict || !CONFLICT_FIELDS.has(conflict.field)) return;

  const set: Partial<typeof people.$inferInsert> = {
    conflicts: p.conflicts.filter((_, i) => i !== index),
  };
  if (choice === "use") {
    const value =
      conflict.field === "seniority"
        ? z.enum(SENIORITIES).parse(conflict.incoming)
        : conflict.field === "warmType"
          ? z.enum(WARM_TYPES).parse(conflict.incoming)
          : conflict.incoming;
    (set as Record<string, unknown>)[conflict.field] = value;
    set.conflicts = p.conflicts.filter((c) => c.field !== conflict.field);
  }
  await db.update(people).set(set).where(eq(people.id, personId));
  revalidatePath(`/roster/${personId}`);
  revalidatePath("/roster");
}

const EmailForm = z.object({
  address: z.string(),
  status: z.enum(EMAIL_STATUSES),
  source: z.string().max(500).optional(),
});

export async function addEmail(
  personId: string,
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requireUser();
  const parsed = EmailForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: "Check the email and status." };
  const address = parseEmails(parsed.data.address)[0];
  if (!address) return { ok: false, error: "That doesn't look like an email address." };
  const db = getDb();
  const [dupe] = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.personId, personId), eq(emails.address, address)))
    .limit(1);
  if (dupe) return { ok: false, error: "That address is already saved." };
  const { status } = parsed.data;
  await db.insert(emails).values({
    personId,
    address,
    status,
    // Rule 1: record where it came from.
    sourceUrl: clean(parsed.data.source) ?? "Added by hand",
    checkedAt: status === "verified" || status === "found" ? new Date() : null,
  });
  revalidatePath(`/roster/${personId}`);
  revalidatePath("/roster");
  return { ok: true, message: "Email added." };
}

export async function removeEmail(personId: string, emailId: string) {
  await requireUser();
  await getDb().delete(emails).where(and(eq(emails.id, emailId), eq(emails.personId, personId)));
  revalidatePath(`/roster/${personId}`);
  revalidatePath("/roster");
}

export async function setOpportunityArchived(id: string, archived: boolean) {
  await requireUser();
  await getDb().update(opportunities).set({ archived }).where(eq(opportunities.id, id));
  revalidatePath("/opportunities");
}

const StageInput = z.enum(STAGES);

/** The sheet's Status dropdown. Her choice counts as a human edit. */
export async function setStatus(personId: string, stage: string): Promise<ActionResult> {
  await requireUser();
  const parsed = StageInput.safeParse(stage);
  if (!parsed.success) return { ok: false, error: "Unknown status." };
  const db = getDb();
  const [p] = await db.select({ edited: people.humanEditedFields }).from(people).where(eq(people.id, personId)).limit(1);
  if (!p) return { ok: false, error: "This contact no longer exists." };
  await db
    .update(people)
    .set({ stage: parsed.data, humanEditedFields: [...new Set([...p.edited, "stage"])] })
    .where(eq(people.id, personId));
  revalidatePath("/roster");
  revalidatePath(`/roster/${personId}`);
  return { ok: true, message: "Saved." };
}

/** Rank a handful by closeness now, inside the request. */
export async function rankNow(): Promise<ActionResult> {
  await requireUser();
  if (!process.env.OPENAI_API_KEY || !process.env.LLM_MODEL_FAST) {
    return { ok: false, error: "Add OPENAI_API_KEY and LLM_MODEL_FAST in Vercel first." };
  }
  const db = getDb();
  const r = await matchPeople({ db, llm: llmFromEnv(db), inventory: await loadInventory(db), now: () => new Date() }, 10);
  revalidatePath("/roster");
  if (r.message) return { ok: false, error: r.message };
  if (r.scored === 0 && r.failed > 0) return { ok: false, error: `Couldn't rank: ${r.firstError}` };
  return { ok: true, message: `Ranked ${r.scored}.${r.failed ? ` ${r.failed} couldn't be ranked.` : ""}` };
}
