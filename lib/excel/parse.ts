import ExcelJS from "exceljs";
import {
  clean,
  domainFrom,
  parseArena,
  parseDeadline,
  parseEmails,
  parseEmailStatus,
  parseOpportunityType,
  parseSeniority,
  parseStage,
  parseWarm,
  safeHref,
  type Arena,
  type EmailStatus,
  type OpportunityType,
  type Seniority,
  type Stage,
  type WarmType,
} from "@/lib/roster/normalize";
import {
  columnLookup,
  headerKey,
  SHEETS,
  OPPORTUNITY_COLUMNS,
  PERSON_COLUMNS,
  type OpportunityKey,
  type PersonKey,
} from "./columns";

export type ParsedEmail = { address: string; status: EmailStatus; sourceUrl: string };

export type PersonRow = {
  ref: string; // "TMT Firms row 4", for messages
  arena: Arena;
  name: string;
  role: string | null;
  seniority: Seniority | null;
  orgName: string | null;
  domain: string | null;
  website: string | null;
  city: string | null;
  emails: ParsedEmail[];
  linkedinUrl: string | null;
  warmType: WarmType | null;
  warmNote: string | null;
  hook: string | null;
  focus: string | null;
  stage: Stage | null;
  sourceUrls: string[];
  notes: string | null;
};

export type OpportunityRow = {
  ref: string;
  title: string;
  orgName: string | null;
  type: OpportunityType;
  arena: Arena | null;
  location: string | null;
  deadline: string | null; // ISO date, only when the sheet had a real date
  deadlineText: string | null;
  url: string | null;
  source: string | null;
  note: string | null;
  archived: boolean;
};

export type ParseIssue = { ref: string; message: string };

export type ParsedWorkbook = {
  people: PersonRow[];
  opportunities: OpportunityRow[];
  issues: ParseIssue[];
  ignoredColumns: { sheet: string; columns: string[] }[];
};

type CellValue = ExcelJS.CellValue;

/** Text of a cell, whatever exceljs gives back (rich text, formulas, links). */
function cellText(value: CellValue): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value) return clean(value.richText.map((r) => r.text).join(""));
    if ("hyperlink" in value) {
      const text = typeof value.text === "string" ? value.text : cellText(value.text as CellValue);
      return clean(text) ?? clean(value.hyperlink);
    }
    if ("result" in value) return cellText(value.result as CellValue);
    if ("error" in value) return null;
    return null;
  }
  return clean(String(value));
}

/** For link columns: the hyperlink target beats display text like "Profile". */
function cellLink(value: CellValue): string | null {
  if (value && typeof value === "object" && "hyperlink" in value) {
    return clean(value.hyperlink.replace(/^mailto:/i, ""));
  }
  return cellText(value);
}

function cellDate(value: CellValue): Date | string | null {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && "result" in value && value.result instanceof Date) {
    return value.result;
  }
  return cellText(value);
}

function sheetKind(name: string): "people" | "opportunities" | null {
  const k = name.toLowerCase();
  if (/opportunit|internship|scholarship|programme|program|openings/.test(k)) return "opportunities";
  if (/tmt|firm|law|legal ?tech|founder|startup|people|contacts|roster/.test(k)) return "people";
  return null;
}

/** Find the header row: the first of the top 5 rows naming 2+ known columns. */
function findHeader<K extends string>(
  sheet: ExcelJS.Worksheet,
  lookup: Map<string, K>,
): { row: number; columns: Map<number, K>; ignored: string[] } | null {
  for (let r = 1; r <= Math.min(5, sheet.rowCount); r++) {
    const columns = new Map<number, K>();
    const ignored: string[] = [];
    const seen = new Set<K>();
    sheet.getRow(r).eachCell((cell, col) => {
      const text = cellText(cell.value);
      if (!text) return;
      const key = lookup.get(headerKey(text));
      if (key && !seen.has(key)) {
        columns.set(col, key);
        seen.add(key);
      } else {
        ignored.push(text);
      }
    });
    if (columns.size >= 2) return { row: r, columns, ignored };
  }
  return null;
}

function splitList(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(/[\s,;|]+/)
    .map((s) => s.trim())
    .map((s) => safeHref(s))
    .filter((s): s is string => s !== null);
}

export async function parseWorkbook(
  data: ArrayBuffer | Buffer,
  fileName = "upload.xlsx",
): Promise<ParsedWorkbook> {
  const wb = new ExcelJS.Workbook();
  // exceljs's Buffer type predates Node's generic Buffer; the bytes are the same.
  await wb.xlsx.load(data as unknown as ExcelJS.Buffer);

  const out: ParsedWorkbook = { people: [], opportunities: [], issues: [], ignoredColumns: [] };
  const personLookup = columnLookup(PERSON_COLUMNS);
  const oppLookup = columnLookup(OPPORTUNITY_COLUMNS);

  for (const sheet of wb.worksheets) {
    if (sheet.state !== "visible") continue;
    // The Outreach tab is a view of the other sheets, not data to import.
    if (sheet.name.trim().toLowerCase() === SHEETS.outreach.toLowerCase()) continue;
    let kind = sheetKind(sheet.name);
    let header = kind === "opportunities" ? findHeader(sheet, oppLookup) : findHeader(sheet, personLookup);

    // Unrecognised sheet name: decide from its headers.
    if (!kind) {
      const asOpp = findHeader(sheet, oppLookup);
      const asPerson = findHeader(sheet, personLookup);
      const oppKeys = new Set(asOpp?.columns.values());
      if (asOpp && oppKeys.has("title") && (oppKeys.has("deadline") || oppKeys.has("type"))) {
        kind = "opportunities";
        header = asOpp;
      } else if (asPerson && new Set(asPerson.columns.values()).has("name")) {
        kind = "people";
        header = asPerson;
      }
    }

    if (!kind || !header) {
      if (sheet.actualRowCount > 0) {
        out.issues.push({
          ref: sheet.name,
          message: "Skipped this sheet: couldn't find a header row with known column names.",
        });
      }
      continue;
    }
    if (header.ignored.length) {
      out.ignoredColumns.push({ sheet: sheet.name, columns: header.ignored });
    }

    const sheetArena = parseArena(sheet.name);

    for (let r = header.row + 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const ref = `${sheet.name} row ${r}`;
      if (kind === "people") {
        const v = {} as Record<PersonKey, CellValue>;
        for (const [col, key] of header.columns as Map<number, PersonKey>) {
          v[key] = row.getCell(col).value;
        }
        const person = toPerson(v, ref, sheetArena, fileName, out.issues);
        if (person) out.people.push(person);
      } else {
        const v = {} as Record<OpportunityKey, CellValue>;
        for (const [col, key] of header.columns as Map<number, OpportunityKey>) {
          v[key] = row.getCell(col).value;
        }
        const opp = toOpportunity(v, ref, out.issues);
        if (opp) out.opportunities.push(opp);
      }
    }
  }
  return out;
}

function toPerson(
  v: Record<PersonKey, CellValue>,
  ref: string,
  sheetArena: Arena | null,
  fileName: string,
  issues: ParseIssue[],
): PersonRow | null {
  const name = cellText(v.name);
  const anyValue = Object.values(v).some((x) => cellText(x));
  if (!name) {
    if (anyValue) issues.push({ ref, message: "Skipped: no name." });
    return null;
  }

  const arena = parseArena(cellText(v.arena)) ?? sheetArena;
  if (!arena) {
    issues.push({
      ref,
      message: `Skipped ${name}: can't tell if this is a TMT firm or legal-tech contact. Add an Arena column or rename the sheet.`,
    });
    return null;
  }

  const website = cellLink(v.website);
  const emailCell = cellLink(v.email);
  const addresses = parseEmails(emailCell);
  if (emailCell && addresses.length === 0) {
    issues.push({ ref, message: `${name}: "${emailCell}" doesn't look like an email address, so it wasn't saved.` });
  }
  const statusText = cellText(v.emailStatus);
  const status = parseEmailStatus(statusText);
  if (statusText && !status) {
    issues.push({ ref, message: `${name}: email status "${statusText}" not recognised; saved as "Not checked".` });
  }
  // Rule 1: every address records where it came from.
  const emailSource = cellLink(v.emailSource);
  const sourceUrl =
    emailSource && /^https?:\/\//i.test(emailSource) ? emailSource : `Imported from ${fileName} (${ref})`;

  const warmText = cellText(v.warm);
  let warmType = parseWarm(warmText);
  let warmNote = cellText(v.warmNote);
  if (warmText && !warmType) {
    // Never guess a relationship: keep her words as a note instead.
    warmType = null;
    warmNote = warmNote ? `${warmNote} (${warmText})` : warmText;
    issues.push({ ref, message: `${name}: warm-lead value "${warmText}" not recognised; kept as a note.` });
  }

  const stageText = cellText(v.stage);
  const stage = parseStage(stageText);
  if (stageText && !stage) {
    issues.push({ ref, message: `${name}: stage "${stageText}" not recognised; left unchanged.` });
  }

  const role = cellText(v.role);
  const orgName = cellText(v.org);

  return {
    ref,
    arena,
    name,
    role,
    seniority: parseSeniority(cellText(v.seniority)),
    orgName,
    domain: domainFrom(website),
    website,
    city: cellText(v.city),
    emails: addresses.map((address) => ({ address, status: status ?? "unknown", sourceUrl })),
    linkedinUrl: safeHref(cellLink(v.linkedin)),
    warmType,
    warmNote,
    hook: cellText(v.hook),
    focus: cellText(v.focus),
    stage,
    sourceUrls: splitList(cellLink(v.sources)),
    notes: cellText(v.notes),
  };
}

function toOpportunity(
  v: Record<OpportunityKey, CellValue>,
  ref: string,
  issues: ParseIssue[],
): OpportunityRow | null {
  const title = cellText(v.title);
  if (!title) {
    if (Object.values(v).some((x) => cellText(x))) issues.push({ ref, message: "Skipped: no title." });
    return null;
  }
  const typeText = cellText(v.type);
  const type = parseOpportunityType(typeText) ?? parseOpportunityType(title);
  if (!type) {
    issues.push({
      ref,
      message: `Skipped "${title}": type ${typeText ? `"${typeText}" ` : ""}not recognised. Use Internship, Vacation scheme, Scholarship, Fellowship, Invitation programme, Job or Clerkship.`,
    });
    return null;
  }
  const deadlineRaw = cellDate(v.deadline);
  const deadline = parseDeadline(deadlineRaw);
  const deadlineText = deadline ? null : typeof deadlineRaw === "string" ? deadlineRaw : null;
  const archivedText = (cellText(v.archived) ?? "").toLowerCase();

  return {
    ref,
    title,
    orgName: cellText(v.org),
    type,
    arena: parseArena(cellText(v.arena)),
    location: cellText(v.location),
    deadline,
    deadlineText,
    url: safeHref(cellLink(v.url)),
    source: cellText(v.source),
    note: cellText(v.note),
    archived: ["yes", "y", "true", "1", "archived"].includes(archivedText),
  };
}
