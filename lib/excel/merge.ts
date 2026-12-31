/**
 * Merge rules for imports (CLAUDE.md section 5), as pure functions so they
 * can be tested without a database.
 *
 * - Empty field, sheet has a value: fill it in.
 * - Same value (ignoring case and spacing): nothing to do.
 * - Different value, field never edited in the app: the sheet wins.
 * - Different value, field edited in the app: keep the app value and record
 *   a conflict for her to resolve. A human edit is never overwritten.
 * - Stage only moves forward from "Not contacted"; the app owns it after that.
 * - Source links are merged, never dropped.
 */
import type { FieldConflict } from "@/lib/db/schema";
import {
  normUrl,
  sameText,
  seniorityFromRole,
  type Seniority,
  type Stage,
  type WarmType,
} from "@/lib/roster/normalize";
import type { OpportunityRow, PersonRow } from "./parse";

export const PERSON_TEXT_FIELDS = [
  "role",
  "city",
  "linkedinUrl",
  "warmNote",
  "hook",
  "focus",
  "notes",
] as const;
export type PersonTextField = (typeof PERSON_TEXT_FIELDS)[number];

export type PersonState = {
  role: string | null;
  city: string | null;
  seniority: Seniority;
  linkedinUrl: string | null;
  warmType: WarmType;
  warmNote: string | null;
  hook: string | null;
  focus: string | null;
  stage: Stage;
  notes: string | null;
  sourceUrls: string[];
  humanEditedFields: string[];
  conflicts: FieldConflict[];
};

export type PersonChanges = Partial<
  Pick<PersonState, PersonTextField | "seniority" | "warmType" | "stage" | "sourceUrls" | "conflicts">
>;

export type PersonMerge = {
  changes: PersonChanges;
  changedFields: string[];
  newConflicts: FieldConflict[];
};

export const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  role: "Role",
  seniority: "Seniority",
  linkedinUrl: "LinkedIn",
  warmType: "Warm lead",
  warmNote: "Warm note",
  hook: "Hook",
  focus: "Focus",
  stage: "Stage",
  notes: "Notes",
  sourceUrls: "Sources",
  org: "Firm / company",
  city: "City",
  email: "Email",
};

function same(field: string, a: string | null, b: string | null): boolean {
  return field === "linkedinUrl" ? normUrl(a) === normUrl(b) : sameText(a, b);
}

export function mergeUrls(existing: string[], incoming: string[]): string[] {
  const seen = new Set(existing.map((u) => normUrl(u)));
  const out = [...existing];
  for (const u of incoming) {
    const k = normUrl(u);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(u);
    }
  }
  return out;
}

export function mergePerson(
  existing: PersonState,
  incoming: PersonRow,
  source: string,
  now: Date = new Date(),
): PersonMerge {
  const changes: PersonChanges = {};
  const changedFields: string[] = [];
  const newConflicts: FieldConflict[] = [];
  const edited = new Set(existing.humanEditedFields);

  const conflict = (field: string, kept: string, value: string) => {
    const already = existing.conflicts.some(
      (c) => c.field === field && sameText(c.incoming, value),
    );
    if (!already) {
      newConflicts.push({ field, kept, incoming: value, source, at: now.toISOString() });
    }
  };

  for (const field of PERSON_TEXT_FIELDS) {
    const value = incoming[field];
    const current = existing[field];
    if (value == null || same(field, current, value)) continue;
    if (current == null || current === "") {
      changes[field] = value;
      changedFields.push(field);
    } else if (edited.has(field)) {
      conflict(field, current, value);
    } else {
      changes[field] = value;
      changedFields.push(field);
    }
  }

  // Seniority: an explicit column wins over a guess from the role.
  const role = changes.role ?? existing.role;
  const wantSeniority: Seniority | null =
    incoming.seniority ??
    (existing.seniority === "other" ? seniorityFromRole(role) : null);
  if (wantSeniority && wantSeniority !== "other" && wantSeniority !== existing.seniority) {
    if (existing.seniority !== "other" && edited.has("seniority")) {
      conflict("seniority", existing.seniority, wantSeniority);
    } else {
      changes.seniority = wantSeniority;
      changedFields.push("seniority");
    }
  }

  // Warm lead: a blank or "no" in the sheet never clears a known relationship.
  const warm = incoming.warmType;
  if (warm && warm !== "none" && warm !== existing.warmType) {
    if (existing.warmType !== "none" && edited.has("warmType")) {
      conflict("warmType", existing.warmType, warm);
    } else {
      changes.warmType = warm;
      changedFields.push("warmType");
    }
  }

  if (incoming.stage && incoming.stage !== "new" && existing.stage === "new") {
    changes.stage = incoming.stage;
    changedFields.push("stage");
  }

  const urls = mergeUrls(existing.sourceUrls, incoming.sourceUrls);
  if (urls.length !== existing.sourceUrls.length) {
    changes.sourceUrls = urls;
    changedFields.push("sourceUrls");
  }

  if (newConflicts.length) changes.conflicts = [...existing.conflicts, ...newConflicts];

  return { changes, changedFields, newConflicts };
}

/** Values for a brand-new person from a sheet row. */
export function newPersonValues(incoming: PersonRow) {
  return {
    name: incoming.name,
    role: incoming.role,
    city: incoming.city,
    seniority: incoming.seniority ?? seniorityFromRole(incoming.role),
    arena: incoming.arena,
    linkedinUrl: incoming.linkedinUrl,
    warmType: incoming.warmType ?? ("none" as const),
    warmNote: incoming.warmNote,
    hook: incoming.hook,
    focus: incoming.focus,
    stage: incoming.stage ?? ("new" as const),
    notes: incoming.notes,
    sourceUrls: mergeUrls([], incoming.sourceUrls),
  };
}

export type OpportunityState = {
  title: string;
  orgName: string | null;
  type: OpportunityRow["type"];
  arena: OpportunityRow["arena"];
  location: string | null;
  deadline: string | null;
  deadlineText: string | null;
  url: string | null;
  source: string | null;
  note: string | null;
  archived: boolean;
};

const OPP_TEXT_FIELDS = ["title", "orgName", "location", "url", "source", "note"] as const;

/** Opportunities have no in-app edits yet, so the sheet wins on any difference. */
export function mergeOpportunity(existing: OpportunityState, incoming: OpportunityRow) {
  const changes: Partial<OpportunityState> = {};
  for (const f of OPP_TEXT_FIELDS) {
    const value = incoming[f];
    if (value != null && !sameText(existing[f], value)) changes[f] = value;
  }
  if (incoming.type !== existing.type) changes.type = incoming.type;
  if (incoming.arena && incoming.arena !== existing.arena) changes.arena = incoming.arena;
  // A real date always beats text; text never replaces a known date.
  if (incoming.deadline && incoming.deadline !== existing.deadline) {
    changes.deadline = incoming.deadline;
    changes.deadlineText = null;
  } else if (!existing.deadline && incoming.deadlineText && !sameText(existing.deadlineText, incoming.deadlineText)) {
    changes.deadlineText = incoming.deadlineText;
  }
  // Archiving happens in the app; a sheet can archive but never un-archive.
  if (incoming.archived && !existing.archived) changes.archived = true;
  return changes;
}
