/**
 * The 7-column sheet (CLAUDE.md section 15, decision 2), shared by the Excel
 * "Outreach" tab and the Google Sheets CSV link.
 */
import { EMAIL_STATUS_LABELS, STAGE_LABELS } from "@/lib/roster/normalize";
import type { RosterPerson } from "@/lib/roster/queries";

export const SHEET_COLUMNS = ["Name", "Position", "Email", "Company", "Team and work", "Status", "Action"] as const;

export type SheetRow = Record<(typeof SHEET_COLUMNS)[number], string>;

/** The app's public URL, for links in sheets. Null when unknown (local dev). */
export function appBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.APP_URL ?? (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : env.AUTH_URL);
  return raw ? raw.replace(/\/+$/, "") : null;
}

export function sheetRow(p: RosterPerson, baseUrl: string | null): SheetRow {
  const email = p.bestEmail;
  return {
    Name: p.name,
    Position: p.role ?? "",
    Email: email ? `${email.address} (${EMAIL_STATUS_LABELS[email.status]})` : "",
    Company: p.org?.name ?? "",
    "Team and work": [p.focus, p.hook].filter(Boolean).join(". "),
    Status: STAGE_LABELS[p.stage],
    // Opens the app's draft page, which creates the Gmail draft and opens it.
    Action: baseUrl && email ? `${baseUrl}/draft/${p.id}?kind=${p.stage === "new" || p.stage === "queued" ? "first" : "follow_up"}` : baseUrl ? `${baseUrl}/roster/${p.id}` : "",
  };
}

/** Spreadsheets run cells starting with = + - @ as formulas; scraped text must not. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: SheetRow[]): string {
  const lines = [SHEET_COLUMNS.join(","), ...rows.map((r) => SHEET_COLUMNS.map((c) => csvCell(r[c])).join(","))];
  return `${lines.join("\r\n")}\r\n`;
}
