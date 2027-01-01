/**
 * Pure helpers shared by Excel import/export, merge rules and the roster UI.
 * Dedupe key (CLAUDE.md section 5): lowercased name + org domain, falling
 * back to the normalised org name when no domain is known.
 */

export const ARENAS = ["tech_law", "legal_tech"] as const;
export type Arena = (typeof ARENAS)[number];

export const STAGES = [
  "new",
  "queued",
  "drafted",
  "sent",
  "following_up",
  "replied",
  "meeting",
  "closed",
  "do_not_contact",
] as const;
export type Stage = (typeof STAGES)[number];

export const EMAIL_STATUSES = ["verified", "found", "pattern", "unknown"] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const WARM_TYPES = [
  "worked_with",
  "alumni",
  "alumni_unverified",
  "course",
  "event",
  "none",
] as const;
export type WarmType = (typeof WARM_TYPES)[number];

export const SENIORITIES = ["partner", "associate", "counsel", "founder", "other"] as const;
export type Seniority = (typeof SENIORITIES)[number];

export const OPPORTUNITY_TYPES = [
  "internship",
  "vacation_scheme",
  "scholarship",
  "fellowship",
  "invitation_programme",
  "job",
  "clerkship",
] as const;
export type OpportunityType = (typeof OPPORTUNITY_TYPES)[number];

// Plain-language labels (CLAUDE.md section 10). Export writes these; import
// accepts them as well as the raw values.
export const STAGE_LABELS: Record<Stage, string> = {
  new: "Not contacted",
  queued: "Queued",
  drafted: "Draft ready",
  sent: "Emailed",
  following_up: "Waiting for reply",
  replied: "Replied",
  meeting: "Meeting",
  closed: "Closed",
  do_not_contact: "Do not contact",
};

export const EMAIL_STATUS_LABELS: Record<EmailStatus, string> = {
  verified: "Verified",
  found: "Found on a public page",
  pattern: "Guessed from firm pattern",
  unknown: "Not checked",
};

export const WARM_LABELS: Record<WarmType, string> = {
  worked_with: "Worked with",
  alumni: "Alumni",
  alumni_unverified: "Alumni (unconfirmed)",
  course: "Course",
  event: "Event",
  none: "",
};

export const SENIORITY_LABELS: Record<Seniority, string> = {
  partner: "Partner",
  associate: "Associate",
  counsel: "Counsel",
  founder: "Founder",
  other: "Other",
};

export const OPPORTUNITY_TYPE_LABELS: Record<OpportunityType, string> = {
  internship: "Internship",
  vacation_scheme: "Vacation scheme",
  scholarship: "Scholarship",
  fellowship: "Fellowship",
  invitation_programme: "Invitation programme",
  job: "Job",
  clerkship: "Clerkship",
};

export const ARENA_LABELS: Record<Arena, string> = {
  tech_law: "TMT firm",
  legal_tech: "Legal tech",
};

/** Trim and collapse whitespace; empty strings become null. */
export function clean(value: string | null | undefined): string | null {
  if (value == null) return null;
  const s = value.replace(/\s+/g, " ").trim();
  return s === "" ? null : s;
}

function fold(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const HONORIFICS = /^(?:(?:mr|mrs|ms|miss|dr|adv|advocate|justice|hon'?ble|prof)\.?\s+)+/;

/** Name for dedupe: no accents, case, punctuation or honorifics. */
export function normName(name: string): string {
  return fold(name)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(HONORIFICS, "")
    .trim();
}

const ORG_SUFFIXES =
  /\b(?:llp|llc|pvt|private|ltd|limited|inc|incorporated|co|company|corp|corporation)\b/g;

/** Organisation name for matching: "&" = "and", legal suffixes dropped. */
export function normOrg(name: string): string {
  return fold(name)
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(ORG_SUFFIXES, " ")
    .replace(/\band\s*$/, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "https://www.Trilegal.com/team" → "trilegal.com". Null if not a URL/domain. */
export function domainFrom(value: string | null | undefined): string | null {
  const s = clean(value);
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const host = new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** URL for comparison and dedupe: no scheme, www, trailing slash or hash. */
export function normUrl(value: string | null | undefined): string | null {
  const s = clean(value);
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${path}${u.search}`;
  } catch {
    return s.toLowerCase();
  }
}

/**
 * Keys a person may already be stored under, best first. A person saved
 * before their firm's domain was known still matches by firm name.
 */
export function personKeys(
  name: string,
  org: { domain?: string | null; name?: string | null },
): string[] {
  const n = normName(name);
  const keys: string[] = [];
  if (org.domain) keys.push(`${n}|${org.domain}`);
  const orgName = org.name ? normOrg(org.name) : "";
  if (orgName) keys.push(`${n}|${orgName}`);
  if (keys.length === 0) keys.push(`${n}|`);
  return keys;
}

export function opportunityKey(o: {
  url?: string | null;
  title: string;
  orgName?: string | null;
}): string {
  const url = normUrl(o.url);
  if (url) return `url:${url}`;
  return `title:${normName(o.title)}|${o.orgName ? normOrg(o.orgName) : ""}`;
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

/** Every valid-looking address in a cell; "mailto:" and "<...>" tolerated. */
export function parseEmails(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[\s,;/]+/)
    .map((p) => p.replace(/^mailto:/i, "").replace(/^<|>$/g, "").toLowerCase())
    .filter((p) => EMAIL_RE.test(p));
}

/** Reverse lookup for a label or raw value, case- and spacing-insensitive. */
function fromLabel<T extends string>(
  value: string | null | undefined,
  labels: Record<T, string>,
  extra: Record<string, T> = {},
): T | null {
  const v = clean(value);
  if (!v) return null;
  const k = v.toLowerCase().replace(/[\s_-]+/g, " ");
  for (const [raw, label] of Object.entries(labels) as [T, string][]) {
    if (k === raw.replace(/_/g, " ") || (label && k === label.toLowerCase())) return raw;
  }
  return extra[k] ?? null;
}

export function parseStage(value: string | null | undefined): Stage | null {
  return fromLabel(value, STAGE_LABELS, {
    "to contact": "new",
    "not started": "new",
    draft: "drafted",
    "email sent": "sent",
    contacted: "sent",
    "follow up": "following_up",
    "following up": "following_up",
    "awaiting reply": "following_up",
    "no reply": "following_up",
    "meeting booked": "meeting",
    call: "meeting",
    dnc: "do_not_contact",
  });
}

export function parseEmailStatus(value: string | null | undefined): EmailStatus | null {
  return fromLabel(value, EMAIL_STATUS_LABELS, {
    confirmed: "verified",
    valid: "verified",
    "firm site": "found",
    website: "found",
    public: "found",
    guess: "pattern",
    guessed: "pattern",
    inferred: "pattern",
    "not checked": "unknown",
    unverified: "unknown",
  });
}

/**
 * Warm-lead cell. Anything unrecognised is reported by the caller and kept
 * as a note, never guessed into a type.
 */
export function parseWarm(value: string | null | undefined): WarmType | null {
  const v = clean(value);
  if (!v) return null;
  const k = v.toLowerCase();
  if (/^(no|none|n|-|cold|false|0)$/.test(k)) return "none";
  const exact = fromLabel(v, WARM_LABELS);
  if (exact) return exact;
  if (/worked|colleague|interned|internship|mentor|boss/.test(k)) return "worked_with";
  if (/alum/.test(k)) return /unverif|unconfirm|\?/.test(k) ? "alumni_unverified" : "alumni";
  if (/course|class|instructor/.test(k)) return "course";
  if (/event|conference|met at/.test(k)) return "event";
  return null;
}

export function parseSeniority(value: string | null | undefined): Seniority | null {
  return fromLabel(value, SENIORITY_LABELS);
}

/** Best guess from a job title; "other" when the title says nothing. */
export function seniorityFromRole(role: string | null | undefined): Seniority {
  const r = (role ?? "").toLowerCase();
  if (/founder|co-founder|cofounder|\bceo\b/.test(r)) return "founder";
  if (/partner/.test(r)) return "partner";
  if (/counsel/.test(r)) return "counsel";
  if (/associate/.test(r)) return "associate";
  return "other";
}

export function parseOpportunityType(value: string | null | undefined): OpportunityType | null {
  const exact = fromLabel(value, OPPORTUNITY_TYPE_LABELS);
  if (exact) return exact;
  const k = (clean(value) ?? "").toLowerCase();
  if (!k) return null;
  if (/vacation|vac scheme/.test(k)) return "vacation_scheme";
  if (/intern/.test(k)) return "internship";
  if (/scholar/.test(k)) return "scholarship";
  if (/fellow/.test(k)) return "fellowship";
  if (/clerk|law research/.test(k)) return "clerkship";
  if (/invit|programme|program|summit|bootcamp/.test(k)) return "invitation_programme";
  if (/job|role|position|associate|analyst|counsel/.test(k)) return "job";
  return null;
}

export function parseArena(value: string | null | undefined): Arena | null {
  const k = (clean(value) ?? "").toLowerCase();
  if (!k) return null;
  if (/legal ?tech|founder|startup/.test(k)) return "legal_tech";
  if (/tmt|tech ?law|firm|law/.test(k)) return "tech_law";
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};

function monthIndex(word: string): number | undefined {
  return MONTHS[word.slice(0, 4)] ?? MONTHS[word.slice(0, 3)];
}

function isoDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m || dt.getUTCDate() !== d) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * A real calendar date or null (CLAUDE.md 1c: never guess). Accepts a Date,
 * YYYY-MM-DD, DD/MM/YYYY (Indian order), "12 Jan 2027" and "Jan 12, 2027".
 * Anything without a year, like "15 March" or "Rolling", returns null.
 */
export function parseDeadline(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const s = value.trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ");
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return isoDate(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return isoDate(+m[3], +m[2] - 1, +m[1]);
  m = s.match(/^(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})$/);
  if (m && monthIndex(m[2]) !== undefined) return isoDate(+m[3], monthIndex(m[2])!, +m[1]);
  m = s.match(/^([a-z]+)\.?\s+(\d{1,2})\s+(\d{4})$/);
  if (m && monthIndex(m[1]) !== undefined) return isoDate(+m[3], monthIndex(m[1])!, +m[2]);
  return null;
}

/** Compare cell values loosely: case and spacing don't count as a change. */
export function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  return (clean(a) ?? "").toLowerCase() === (clean(b) ?? "").toLowerCase();
}

/**
 * A link safe to render as an href: http(s) only. "linkedin.com/in/x" gains
 * https://; javascript:, data: and anything else return null.
 */
export function safeHref(value: string | null | undefined): string | null {
  const s = clean(value);
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s) ? `https://${s}` : null;
}
