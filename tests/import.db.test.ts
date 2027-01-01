/**
 * Phase 1 acceptance (CLAUDE.md section 11) against a real Postgres.
 * Runs only when TEST_DATABASE_URL is set, e.g.
 *   TEST_DATABASE_URL=postgres://dev:dev@localhost:5432/outreach_test npm test
 */
import { eq, sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { buildWorkbook } from "@/lib/excel/export";
import { runImport } from "@/lib/excel/import";
import { parseWorkbook } from "@/lib/excel/parse";
import { listOpportunities, listPeople } from "@/lib/roster/queries";
import { makeWorkbook, SEED } from "./helpers/workbook";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("Excel import against Postgres", () => {
  let pool: Pool;
  let db: Db;

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    db = drizzle(pool, { schema }) as unknown as Db;
    await migrate(db, { migrationsFolder: "drizzle" });
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await db.execute(
      sql`truncate people, organizations, emails, opportunities, sequences, touches, suppression restart identity cascade`,
    );
  });

  async function importSeed(dryRun = false, sheets = SEED) {
    const parsed = await parseWorkbook(await makeWorkbook(sheets), "seed.xlsx");
    return runImport(db, parsed, { dryRun, source: "seed.xlsx" });
  }

  async function countRows() {
    const [p] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.people);
    const [o] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.organizations);
    const [e] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.emails);
    const [op] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.opportunities);
    return { people: p.n, orgs: o.n, emails: e.n, opportunities: op.n };
  }

  it("a dry run reports changes but writes nothing", async () => {
    const report = await importSeed(true);
    expect(report.counts.new).toBe(6); // 4 people + 2 opportunities
    expect(await countRows()).toEqual({ people: 0, orgs: 0, emails: 0, opportunities: 0 });
  });

  it("importing the seed twice creates no duplicates", async () => {
    const first = await importSeed();
    expect(first.counts).toEqual({ new: 6, updated: 0, unchanged: 0, conflict: 0 });
    const after1 = await countRows();
    expect(after1).toEqual({ people: 4, orgs: 3, emails: 2, opportunities: 2 });

    const second = await importSeed();
    expect(second.counts).toEqual({ new: 0, updated: 0, unchanged: 6, conflict: 0 });
    expect(await countRows()).toEqual(after1);
  });

  it("an edited field survives re-import, with the sheet value kept as a conflict", async () => {
    await importSeed();
    const [alex] = await db.select().from(schema.people).where(eq(schema.people.name, "Alex Partner"));
    // What the contact page does when she edits the hook.
    await db
      .update(schema.people)
      .set({ hook: "Her own hook", humanEditedFields: ["hook"] })
      .where(eq(schema.people.id, alex.id));

    const report = await importSeed();
    const item = report.items.find((i) => i.label.startsWith("Alex Partner"))!;
    expect(item.action).toBe("conflict");
    expect(item.conflicts).toEqual([{ field: "hook", kept: "Her own hook", incoming: "Leads the telecom desk" }]);

    const [after] = await db.select().from(schema.people).where(eq(schema.people.id, alex.id));
    expect(after.hook).toBe("Her own hook");
    expect(after.conflicts).toHaveLength(1);

    // A third import doesn't pile up the same conflict again.
    const third = await importSeed();
    expect(third.items.find((i) => i.label.startsWith("Alex Partner"))!.action).toBe("unchanged");
    const [again] = await db.select().from(schema.people).where(eq(schema.people.id, alex.id));
    expect(again.conflicts).toHaveLength(1);
  });

  it("matches a firm once its domain is known, without duplicating people", async () => {
    await importSeed();
    const report = await importSeed(false, {
      "TMT Firms": [
        ["Name", "Firm", "Website"],
        ["Bo Associate", "Example Law", "examplelaw.in"],
      ],
    });
    expect(report.counts).toMatchObject({ new: 0 });
    expect((await countRows()).people).toBe(4);
  });

  it("export then re-import changes nothing, and warm leads come first", async () => {
    await importSeed();
    const peopleList = await listPeople(db);
    expect(peopleList[0].name).toBe("Alex Partner");

    const file = await buildWorkbook(peopleList, await listOpportunities(db, { includeArchived: true }));
    // First tab: the 7-column sheet, skipped on import.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file as unknown as ExcelJS.Buffer);
    expect(wb.worksheets[0].name).toBe("Outreach");
    expect((wb.worksheets[0].getRow(1).values as unknown[]).slice(1)).toEqual([
      "Name", "Position", "Email", "Company", "Team and work", "Status", "Action",
    ]);
    expect(wb.worksheets[0].rowCount).toBe(1 + peopleList.length);
    const parsed = await parseWorkbook(file, "export.xlsx");
    expect(parsed.issues.filter((i) => !i.message.includes("not recognised; kept as a note"))).toEqual([]);
    const report = await runImport(db, parsed, { dryRun: false, source: "export.xlsx" });
    expect(report.counts).toEqual({ new: 0, updated: 0, unchanged: 6, conflict: 0 });
  });
});
