/**
 * Data model from CLAUDE.md section 5. Change it only through a new migration
 * (`npm run db:generate`), never by editing files in /drizzle by hand.
 */
import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export type FieldConflict = {
  field: string;
  kept: string;
  incoming: string;
  source: string;
  at: string;
};

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const orgType = pgEnum("org_type", [
  "law_firm",
  "legal_tech",
  "think_tank",
  "regulator",
  "other",
]);
export const seniority = pgEnum("seniority", [
  "partner",
  "associate",
  "counsel",
  "founder",
  "other",
]);
export const arena = pgEnum("arena", ["tech_law", "legal_tech"]);
export const warmType = pgEnum("warm_type", [
  "worked_with",
  "alumni",
  "alumni_unverified",
  "course",
  "event",
  "none",
]);
export const stage = pgEnum("stage", [
  "new",
  "queued",
  "drafted",
  "sent",
  "following_up",
  "replied",
  "meeting",
  "closed",
  "do_not_contact",
]);
export const emailStatus = pgEnum("email_status", [
  "verified",
  "found",
  "pattern",
  "unknown",
]);
export const opportunityType = pgEnum("opportunity_type", [
  "internship",
  "vacation_scheme",
  "scholarship",
  "fellowship",
  "invitation_programme",
  "job",
  "clerkship",
]);
export const senderStatus = pgEnum("sender_status", [
  "connected",
  "needs_reconnect",
  "removed",
]);
export const sequenceMode = pgEnum("sequence_mode", ["auto", "review", "manual"]);
export const sequenceStatus = pgEnum("sequence_status", [
  "active",
  "paused",
  "replied",
  "exhausted",
  "stopped",
  "suppressed",
]);
export const channel = pgEnum("channel", ["email", "linkedin"]);
export const touchKind = pgEnum("touch_kind", ["first", "follow_up"]);
export const touchStatus = pgEnum("touch_status", [
  "scheduled",
  "drafted",
  "awaiting_review",
  "sent",
  "skipped",
  "failed",
]);

export const organizations = pgTable(
  "organizations",
  {
    id: id(),
    name: text("name").notNull(),
    // Normalised name (lib/roster/normalize.ts) for matching without a domain.
    nameKey: text("name_key").notNull(),
    type: orgType("type").notNull().default("other"),
    website: text("website"),
    domain: text("domain"),
    city: text("city"),
    country: text("country"),
    practiceTags: text("practice_tags").array().notNull().default([]),
    careersUrl: text("careers_url"),
    emailPattern: text("email_pattern"),
    emailPatternConfidence: real("email_pattern_confidence"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("organizations_domain_idx").on(t.domain),
    index("organizations_name_key_idx").on(t.nameKey),
  ],
);

export const people = pgTable(
  "people",
  {
    id: id(),
    orgId: uuid("org_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    role: text("role"),
    seniority: seniority("seniority").notNull().default("other"),
    arena: arena("arena").notNull(),
    linkedinUrl: text("linkedin_url"),
    warmType: warmType("warm_type").notNull().default("none"),
    warmNote: text("warm_note"),
    hook: text("hook"),
    focus: text("focus"),
    stage: stage("stage").notNull().default("new"),
    // Lowercased name + org domain (section 5).
    dedupeKey: text("dedupe_key").notNull(),
    sourceUrls: text("source_urls").array().notNull().default([]),
    // Fields a human edited; imports never overwrite these (merge rule).
    humanEditedFields: text("human_edited_fields").array().notNull().default([]),
    // Values an import wanted to write over a human edit (section 5 merge
    // rule): kept here so she can pick one on the contact page.
    conflicts: jsonb("conflicts").$type<FieldConflict[]>().notNull().default([]),
    notes: text("notes"),
    // The person's own office; falls back to the firm's city.
    city: text("city"),
    // How close their work is to her past projects (lib/people/match.ts):
    // 1 to 5, why, and the inventory IDs it rests on. Adjacency ranks first.
    matchScore: real("match_score"),
    matchReason: text("match_reason"),
    matchRefs: text("match_refs").array().notNull().default([]),
    matchInventoryHash: text("match_inventory_hash"),
    matchScoredAt: timestamp("match_scored_at", { withTimezone: true }),
    // Per-contact cadence override (section 6.3); null = inherit.
    cadenceId: text("cadence_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("people_dedupe_key_idx").on(t.dedupeKey),
    index("people_stage_idx").on(t.stage),
  ],
);

export const emails = pgTable(
  "emails",
  {
    id: id(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    // Rule 1: every address carries status, source_url and checked_at.
    status: emailStatus("status").notNull(),
    sourceUrl: text("source_url"),
    verifierResult: jsonb("verifier_result"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("emails_person_address_idx").on(t.personId, t.address)],
);

export const opportunities = pgTable(
  "opportunities",
  {
    id: id(),
    title: text("title").notNull(),
    orgId: uuid("org_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    orgName: text("org_name"),
    type: opportunityType("type").notNull(),
    arena: arena("arena"),
    location: text("location"),
    // Only a real parsed date; otherwise deadline_text (never guess).
    deadline: date("deadline"),
    deadlineText: text("deadline_text"),
    url: text("url"),
    // Normalised URL, or title + organisation when there is no URL.
    dedupeKey: text("dedupe_key").notNull(),
    source: text("source"),
    note: text("note"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    archived: boolean("archived").notNull().default(false),
    // Strict fit against her inventory (lib/opportunities/fit.ts): 1 to 5 in
    // half steps, why, the biggest gap, and the inventory IDs it rests on.
    fitScore: real("fit_score"),
    fitReason: text("fit_reason"),
    fitGap: text("fit_gap"),
    fitRefs: text("fit_refs").array().notNull().default([]),
    // Hash of the inventory it was scored against; a new inventory = re-score.
    fitInventoryHash: text("fit_inventory_hash"),
    fitScoredAt: timestamp("fit_scored_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("opportunities_dedupe_key_idx").on(t.dedupeKey)],
);

export const senderAccounts = pgTable("sender_accounts", {
  id: id(),
  // The logged-in user who connected this account.
  ownerEmail: text("owner_email").notNull(),
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  signature: text("signature"),
  // AES-GCM via lib/crypto.ts; never stored in plain text.
  encryptedRefreshToken: text("encrypted_refresh_token"),
  dailyCap: integer("daily_cap").notNull().default(25),
  isDefault: boolean("is_default").notNull().default(false),
  status: senderStatus("status").notNull().default("connected"),
  connectedAt: createdAt(),
});

export const sequences = pgTable(
  "sequences",
  {
    id: id(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    // Pinned to the account that sent the first email (section 7).
    senderAccountId: uuid("sender_account_id").references(
      () => senderAccounts.id,
    ),
    mode: sequenceMode("mode").notNull().default("review"),
    status: sequenceStatus("status").notNull().default("active"),
    cadenceId: text("cadence_id"),
    // Copy of the cadence at start, so later edits never silently apply.
    cadenceSnapshot: jsonb("cadence_snapshot"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    nextTouchAt: timestamp("next_touch_at", { withTimezone: true }),
    touchCount: integer("touch_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("sequences_next_touch_idx").on(t.status, t.nextTouchAt),
    index("sequences_person_idx").on(t.personId),
  ],
);

export const touches = pgTable(
  "touches",
  {
    id: id(),
    sequenceId: uuid("sequence_id")
      .notNull()
      .references(() => sequences.id, { onDelete: "cascade" }),
    channel: channel("channel").notNull(),
    kind: touchKind("kind").notNull(),
    n: integer("n").notNull(),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    status: touchStatus("status").notNull().default("scheduled"),
    subject: text("subject"),
    body: text("body"),
    // Inventory IDs the writer used (rule 3).
    inventoryRefs: text("inventory_refs").array().notNull().default([]),
    gmailDraftId: text("gmail_draft_id"),
    gmailMessageId: text("gmail_message_id"),
    gmailThreadId: text("gmail_thread_id"),
    // Our own Message-ID header on the draft, so a follow-up can reply to it
    // (with gmail.compose only, the app can't read the sent message's ID).
    rfcMessageId: text("rfc_message_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("touches_sequence_idx").on(t.sequenceId, t.n)],
);

// Rule 6: permanent. Nothing may contact an address or person listed here.
export const suppression = pgTable("suppression", {
  id: id(),
  address: text("address"),
  personId: uuid("person_id").references(() => people.id, {
    onDelete: "set null",
  }),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
});

// Key/value settings: profile, cadences, caps, send window, CV, inventory.
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

// ---- Phase 2: discovery ----

export const runKind = pgEnum("run_kind", ["firms", "founders", "opportunities"]);
export const runStatus = pgEnum("run_status", ["queued", "running", "done", "failed"]);

export type RunStats = {
  pagesFetched?: number;
  peopleNew?: number;
  peopleUpdated?: number;
  emailsFound?: number;
  emailsPattern?: number;
  linkedinFound?: number;
  opportunitiesNew?: number;
  opportunitiesUpdated?: number;
  archived?: number;
};

/** One "Run now" or scheduled run, with a plain-language log for the UI. */
export const discoveryRuns = pgTable(
  "discovery_runs",
  {
    id: id(),
    kind: runKind("kind").notNull(),
    // Firm name for a single-firm run; null for "all".
    target: text("target"),
    trigger: text("trigger").notNull().default("manual"), // manual | schedule
    status: runStatus("status").notNull().default("queued"),
    stats: jsonb("stats").$type<RunStats>().notNull().default({}),
    log: jsonb("log").$type<string[]>().notNull().default([]),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("discovery_runs_created_idx").on(t.createdAt)],
);

/** Search results by provider + query, so re-runs cost nothing (section 4). */
export const searchCache = pgTable("search_cache", {
  key: text("key").primaryKey(),
  provider: text("provider").notNull(),
  query: text("query").notNull(),
  results: jsonb("results").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Fetched pages as markdown, keyed by URL. */
export const pageCache = pgTable("page_cache", {
  url: text("url").primaryKey(),
  title: text("title"),
  markdown: text("markdown").notNull(),
  text: text("text").notNull(),
  links: jsonb("links").$type<{ href: string; text: string }[]>().notNull().default([]),
  emails: text("emails").array().notNull().default([]),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Token usage per day, model and task, for the monthly budget. */
export const llmUsage = pgTable(
  "llm_usage",
  {
    id: id(),
    day: date("day").notNull(),
    model: text("model").notNull(),
    task: text("task").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    calls: integer("calls").notNull().default(0),
  },
  (t) => [uniqueIndex("llm_usage_day_model_task_idx").on(t.day, t.model, t.task)],
);

// ---- Step 2: drafts ----

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/**
 * Her CV (and later other files), stored in Postgres rather than Vercel Blob:
 * a Blob URL is reachable by anyone who has it, and a CV carries her phone
 * number. Old versions are kept; exactly one CV is active.
 */
export const files = pgTable(
  "files",
  {
    id: id(),
    kind: text("kind").notNull(), // "cv"
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    active: boolean("active").notNull().default(false),
    uploadedBy: text("uploaded_by"),
    createdAt: createdAt(),
  },
  (t) => [index("files_kind_active_idx").on(t.kind, t.active)],
);
