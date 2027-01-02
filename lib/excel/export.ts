import ExcelJS from "exceljs";
import {
  ARENA_LABELS,
  EMAIL_STATUS_LABELS,
  OPPORTUNITY_TYPE_LABELS,
  SENIORITY_LABELS,
  STAGE_LABELS,
  WARM_LABELS,
} from "@/lib/roster/normalize";
import type { RosterPerson } from "@/lib/roster/queries";
import type { opportunities } from "@/lib/db/schema";
import { appBaseUrl, SHEET_COLUMNS, sheetRow } from "@/lib/sheet/rows";
import { OPPORTUNITY_COLUMNS, PERSON_COLUMNS, SHEETS, type Column } from "./columns";

type Opportunity = typeof opportunities.$inferSelect;

const WARM_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFFFF1C2" },
};
const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFE7E5E4" },
};

function addSheet<K extends string>(
  wb: ExcelJS.Workbook,
  name: string,
  columns: Column<K>[],
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.fill = HEADER_FILL;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

function personRow(p: RosterPerson) {
  const email = p.bestEmail;
  return {
    name: p.name,
    role: p.role,
    seniority: SENIORITY_LABELS[p.seniority],
    org: p.org?.name ?? null,
    website: p.org?.website ?? p.org?.domain ?? null,
    city: p.city ?? p.org?.city ?? null,
    email: email?.address ?? null,
    emailStatus: email ? EMAIL_STATUS_LABELS[email.status] : null,
    emailSource: email?.sourceUrl ?? null,
    linkedin: p.linkedinUrl,
    warm: WARM_LABELS[p.warmType] || null,
    warmNote: p.warmNote,
    hook: p.hook,
    focus: p.focus,
    stage: STAGE_LABELS[p.stage],
    sources: p.sourceUrls.join("\n") || null,
    notes: p.notes,
    arena: ARENA_LABELS[p.arena],
  };
}

/** The 3-sheet workbook. Warm leads are filled amber and listed first. */
export async function buildWorkbook(
  peopleList: RosterPerson[],
  opps: Opportunity[],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Outreach Desk";
  wb.created = new Date();

  // First tab: the 7-column sheet she works from, closest work first.
  const base = appBaseUrl();
  const outreach = wb.addWorksheet(SHEETS.outreach, { views: [{ state: "frozen", ySplit: 1 }] });
  outreach.columns = SHEET_COLUMNS.map((c) => ({
    header: c,
    key: c,
    width: c === "Team and work" ? 50 : c === "Email" ? 36 : c === "Action" ? 18 : 22,
  }));
  outreach.getRow(1).font = { bold: true };
  outreach.getRow(1).fill = HEADER_FILL;
  for (const p of peopleList) {
    const r = sheetRow(p, base);
    const label = r.Action.includes("/draft/") ? (r.Action.endsWith("kind=first") ? "Draft mail" : "Draft follow-up") : "Open";
    const row = outreach.addRow({ ...r, Action: r.Action ? { text: label, hyperlink: r.Action } : "" });
    if (p.warmType !== "none") row.fill = WARM_FILL;
    row.alignment = { vertical: "top", wrapText: true };
  }

  const sheets = {
    tech_law: addSheet(wb, SHEETS.firms, PERSON_COLUMNS),
    legal_tech: addSheet(wb, SHEETS.founders, PERSON_COLUMNS),
  };
  for (const p of peopleList) {
    const row = sheets[p.arena].addRow(personRow(p));
    if (p.warmType !== "none") row.fill = WARM_FILL;
    row.alignment = { vertical: "top", wrapText: true };
  }

  const ows = addSheet(wb, SHEETS.opportunities, OPPORTUNITY_COLUMNS);
  for (const o of opps) {
    const row = ows.addRow({
      title: o.title,
      org: o.orgName,
      type: OPPORTUNITY_TYPE_LABELS[o.type],
      arena: o.arena ? ARENA_LABELS[o.arena] : null,
      location: o.location,
      // Real dates as Excel dates; text deadlines ("Rolling") as text.
      deadline: o.deadline ? new Date(`${o.deadline}T00:00:00Z`) : o.deadlineText,
      url: o.url,
      source: o.source,
      note: o.note,
      archived: o.archived ? "Yes" : null,
      fit: o.fitScore,
      gap: o.fitGap,
    });
    if (o.deadline) row.getCell("deadline").numFmt = "dd mmm yyyy";
    row.alignment = { vertical: "top", wrapText: true };
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
