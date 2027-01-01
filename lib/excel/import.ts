import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { emails, opportunities, organizations, people } from "@/lib/db/schema";
import { normOrg, opportunityKey, personKeys, type EmailStatus } from "@/lib/roster/normalize";
import { mergeOpportunity, mergePerson, newPersonValues } from "./merge";
import type { OpportunityRow, ParsedWorkbook, PersonRow } from "./parse";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type ItemAction = "new" | "updated" | "unchanged" | "conflict";

export type ImportItem = {
  ref: string;
  kind: "person" | "opportunity";
  label: string; // "Nikhil Narendran, Trilegal"
  action: ItemAction;
  fields: string[];
  conflicts: { field: string; kept: string; incoming: string }[];
};

export type ImportReport = {
  dryRun: boolean;
  counts: { new: number; updated: number; unchanged: number; conflict: number };
  orgsCreated: number;
  emailsAdded: number;
  items: ImportItem[];
  issues: ParsedWorkbook["issues"];
  ignoredColumns: ParsedWorkbook["ignoredColumns"];
};

class DryRunRollback extends Error {}

/**
 * Merge a parsed workbook into the database. With dryRun, everything runs
 * inside a transaction that is rolled back, so the preview is exactly what
 * a real import would do.
 */
export async function runImport(
  db: Db,
  parsed: ParsedWorkbook,
  opts: { dryRun: boolean; source: string; now?: Date },
): Promise<ImportReport> {
  const now = opts.now ?? new Date();
  const report: ImportReport = {
    dryRun: opts.dryRun,
    counts: { new: 0, updated: 0, unchanged: 0, conflict: 0 },
    orgsCreated: 0,
    emailsAdded: 0,
    items: [],
    issues: parsed.issues,
    ignoredColumns: parsed.ignoredColumns,
  };

  try {
    await db.transaction(async (tx) => {
      for (const row of parsed.people) {
        const item = await importPerson(tx, row, opts.source, now, report);
        report.items.push(item);
        report.counts[item.action]++;
      }
      for (const row of parsed.opportunities) {
        const item = await importOpportunity(tx, row);
        report.items.push(item);
        report.counts[item.action]++;
      }
      if (opts.dryRun) throw new DryRunRollback();
    });
  } catch (e) {
    if (!(e instanceof DryRunRollback)) throw e;
  }
  return report;
}

async function resolveOrg(tx: Tx, row: PersonRow, report: ImportReport) {
  if (!row.orgName && !row.domain) return null;
  const nameKey = row.orgName ? normOrg(row.orgName) : row.domain!;

  let [org] = row.domain
    ? await tx.select().from(organizations).where(eq(organizations.domain, row.domain)).limit(1)
    : [];
  if (!org) {
    [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.nameKey, nameKey))
      .limit(1);
  }

  if (!org) {
    [org] = await tx
      .insert(organizations)
      .values({
        name: row.orgName ?? row.domain!,
        nameKey,
        type: row.arena === "legal_tech" ? "legal_tech" : "law_firm",
        domain: row.domain,
        website: row.website,
        city: row.city,
        country: "India",
      })
      .returning();
    report.orgsCreated++;
    return org;
  }

  // Fill gaps only; never overwrite what's already known about a firm.
  const fill: Partial<typeof organizations.$inferInsert> = {};
  if (!org.domain && row.domain) fill.domain = row.domain;
  if (!org.website && row.website) fill.website = row.website;
  if (!org.city && row.city) fill.city = row.city;
  if (Object.keys(fill).length) {
    [org] = await tx.update(organizations).set(fill).where(eq(organizations.id, org.id)).returning();
  }
  return org;
}

const TRUSTED: EmailStatus[] = ["verified", "found"];

async function importEmails(tx: Tx, personId: string, row: PersonRow, now: Date) {
  let added = 0;
  for (const e of row.emails) {
    const [existing] = await tx
      .select()
      .from(emails)
      .where(and(eq(emails.personId, personId), eq(emails.address, e.address)))
      .limit(1);
    if (!existing) {
      await tx.insert(emails).values({
        personId,
        address: e.address,
        status: e.status,
        sourceUrl: e.sourceUrl,
        checkedAt: TRUSTED.includes(e.status) ? now : null,
      });
      added++;
    } else if (existing.status === "unknown" && e.status !== "unknown") {
      await tx
        .update(emails)
        .set({ status: e.status, sourceUrl: e.sourceUrl, checkedAt: now })
        .where(eq(emails.id, existing.id));
      added++;
    }
  }
  return added;
}

async function importPerson(
  tx: Tx,
  row: PersonRow,
  source: string,
  now: Date,
  report: ImportReport,
): Promise<ImportItem> {
  const org = await resolveOrg(tx, row, report);
  const keys = personKeys(row.name, { domain: org?.domain ?? row.domain, name: org?.name ?? row.orgName });
  const label = org ? `${row.name}, ${org.name}` : row.name;

  const [existing] = await tx.select().from(people).where(inArray(people.dedupeKey, keys)).limit(1);

  if (!existing) {
    const [created] = await tx
      .insert(people)
      .values({ ...newPersonValues(row), orgId: org?.id ?? null, dedupeKey: keys[0] })
      .returning({ id: people.id });
    report.emailsAdded += await importEmails(tx, created.id, row, now);
    return { ref: row.ref, kind: "person", label, action: "new", fields: [], conflicts: [] };
  }

  const merge = mergePerson(existing, row, source, now);
  const fields = [...merge.changedFields];
  const set: Partial<typeof people.$inferInsert> = { ...merge.changes };
  if (!existing.orgId && org) {
    set.orgId = org.id;
    fields.push("org");
  }
  if (Object.keys(set).length) {
    await tx.update(people).set(set).where(eq(people.id, existing.id));
  }
  const added = await importEmails(tx, existing.id, row, now);
  report.emailsAdded += added;
  if (added) fields.push("email");

  const conflicts = merge.newConflicts.map(({ field, kept, incoming }) => ({ field, kept, incoming }));
  const action: ItemAction = conflicts.length ? "conflict" : fields.length ? "updated" : "unchanged";
  return { ref: row.ref, kind: "person", label, action, fields, conflicts };
}

async function importOpportunity(tx: Tx, row: OpportunityRow): Promise<ImportItem> {
  const dedupeKey = opportunityKey(row);
  const label = row.orgName ? `${row.title}, ${row.orgName}` : row.title;
  const [existing] = await tx
    .select()
    .from(opportunities)
    .where(eq(opportunities.dedupeKey, dedupeKey))
    .limit(1);

  if (!existing) {
    await tx.insert(opportunities).values({
      title: row.title,
      orgName: row.orgName,
      type: row.type,
      arena: row.arena,
      location: row.location,
      deadline: row.deadline,
      deadlineText: row.deadlineText,
      url: row.url,
      source: row.source,
      note: row.note,
      archived: row.archived,
      dedupeKey,
    });
    return { ref: row.ref, kind: "opportunity", label, action: "new", fields: [], conflicts: [] };
  }

  const changes = mergeOpportunity(existing, row);
  const fields = Object.keys(changes);
  if (fields.length) {
    await tx.update(opportunities).set(changes).where(eq(opportunities.id, existing.id));
  }
  return {
    ref: row.ref,
    kind: "opportunity",
    label,
    action: fields.length ? "updated" : "unchanged",
    fields,
    conflicts: [],
  };
}
