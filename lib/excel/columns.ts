/**
 * The workbook format (CLAUDE.md 6.1): three sheets. Export writes `header`;
 * import accepts the header or any alias, ignoring case and punctuation.
 */

export const SHEETS = {
  // A read-only view (the 7-column sheet); import skips it.
  outreach: "Outreach",
  firms: "TMT Firms",
  founders: "Legal Tech Founders",
  opportunities: "Opportunities",
} as const;

export type Column<K extends string> = {
  key: K;
  header: string;
  aliases: string[];
  width: number;
};

export type PersonKey =
  | "name"
  | "role"
  | "seniority"
  | "org"
  | "website"
  | "city"
  | "email"
  | "emailStatus"
  | "emailSource"
  | "linkedin"
  | "warm"
  | "warmNote"
  | "hook"
  | "focus"
  | "stage"
  | "sources"
  | "notes"
  | "arena";

export const PERSON_COLUMNS: Column<PersonKey>[] = [
  { key: "name", header: "Name", width: 24, aliases: ["full name", "contact", "contact name", "person", "partner", "partner name", "founder", "founder name"] },
  { key: "role", header: "Role", width: 26, aliases: ["title", "designation", "position", "job title"] },
  { key: "seniority", header: "Seniority", width: 12, aliases: ["level"] },
  { key: "org", header: "Firm / company", width: 28, aliases: ["firm", "company", "organisation", "organization", "org", "law firm", "startup"] },
  { key: "website", header: "Website", width: 24, aliases: ["domain", "firm website", "company website", "web"] },
  { key: "city", header: "City", width: 14, aliases: ["location", "office", "based in"] },
  { key: "email", header: "Email", width: 30, aliases: ["email address", "e mail", "mail", "email id"] },
  { key: "emailStatus", header: "Email status", width: 22, aliases: ["email confidence", "email verified", "verified"] },
  { key: "emailSource", header: "Email source", width: 30, aliases: ["source of email", "email found at"] },
  { key: "linkedin", header: "LinkedIn", width: 34, aliases: ["linkedin url", "linkedin profile", "li", "linkedin link"] },
  { key: "warm", header: "Warm lead", width: 18, aliases: ["warm", "warm type", "relationship", "connection"] },
  { key: "warmNote", header: "Warm note", width: 28, aliases: ["relationship note", "how we know", "how i know them"] },
  { key: "hook", header: "Hook", width: 40, aliases: ["personal hook", "talking point", "why them", "angle"] },
  { key: "focus", header: "Focus", width: 28, aliases: ["practice", "practice area", "area", "specialisation", "specialization", "what they do", "product"] },
  { key: "stage", header: "Stage", width: 18, aliases: ["status", "outreach status", "outreach stage"] },
  { key: "sources", header: "Sources", width: 40, aliases: ["source", "source url", "source urls", "profile url", "profile", "link"] },
  { key: "notes", header: "Notes", width: 30, aliases: ["note", "comments", "comment", "remarks"] },
  { key: "arena", header: "Arena", width: 12, aliases: ["category", "type", "segment"] },
];

export type OpportunityKey =
  | "title"
  | "org"
  | "type"
  | "arena"
  | "location"
  | "deadline"
  | "url"
  | "source"
  | "note"
  | "archived"
  | "fit"
  | "gap";

export const OPPORTUNITY_COLUMNS: Column<OpportunityKey>[] = [
  { key: "title", header: "Title", width: 36, aliases: ["opportunity", "name", "role", "position", "programme", "program"] },
  { key: "org", header: "Organisation", width: 26, aliases: ["organization", "org", "firm", "company", "host", "offered by", "by"] },
  { key: "type", header: "Type", width: 20, aliases: ["category", "kind"] },
  { key: "arena", header: "Arena", width: 12, aliases: ["segment"] },
  { key: "location", header: "Location", width: 16, aliases: ["city", "where", "mode"] },
  { key: "deadline", header: "Deadline", width: 16, aliases: ["last date", "apply by", "closing date", "due", "due date", "deadline date"] },
  { key: "url", header: "Link", width: 40, aliases: ["url", "apply link", "application link", "website"] },
  { key: "source", header: "Source", width: 18, aliases: ["found on", "via"] },
  { key: "note", header: "Note", width: 36, aliases: ["notes", "details", "description", "comments", "eligibility"] },
  { key: "archived", header: "Archived", width: 10, aliases: [] },
  // Written on export; ignored on import (scores come from the app).
  { key: "fit", header: "Fit (1-5)", width: 10, aliases: ["fit score", "fit"] },
  { key: "gap", header: "Biggest gap", width: 40, aliases: [] },
];

export function headerKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Map normalised header text → column key, header first, then aliases. */
export function columnLookup<K extends string>(columns: Column<K>[]): Map<string, K> {
  const map = new Map<string, K>();
  for (const c of columns) map.set(headerKey(c.header), c.key);
  for (const c of columns) {
    for (const a of c.aliases) {
      const k = headerKey(a);
      if (!map.has(k)) map.set(k, c.key);
    }
  }
  return map;
}
