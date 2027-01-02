/**
 * The writer and critic (CLAUDE.md sections 6.2 and 9; rule 3). The model
 * writes only the tailored paragraph and subject; code builds the rest of
 * the email and enforces the limits below. Fails closed: if the paragraph
 * still has problems after one rewrite, no draft is made.
 */
import { z } from "zod";
import type { Llm } from "@/lib/integrations/llm";
import { parseInventoryIds, type Inventory } from "@/lib/profile/inventory";
import { prompt } from "@/lib/prompts";

export type Kind = "first" | "follow_up";

export type Recipient = {
  name: string;
  role: string | null;
  org: string | null;
  arena: "tech_law" | "legal_tech";
  focus: string | null;
  hook: string | null;
  closeness: string | null; // the closeness reason, if ranked
};

export const WriterAnswer = z.object({
  subject: z.string(),
  paragraph: z.string(),
  inventoryRefs: z.array(z.string()),
});

export const CriticAnswer = z.object({
  approved: z.boolean(),
  problems: z.array(z.string()),
});

export class DraftRejectedError extends Error {
  constructor(public problems: string[]) {
    super(`The email didn't pass the checks: ${problems.join(" ")}`);
  }
}

const LIMITS: Record<Kind, { min: number; max: number }> = {
  first: { min: 50, max: 140 },
  follow_up: { min: 20, max: 90 },
};

function words(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** Deterministic checks the model can't talk its way past. */
export function checkDraft(
  d: { subject: string; paragraph: string; inventoryRefs: string[] },
  kind: Kind,
  knownIds: Set<string>,
): { refs: string[]; problems: string[] } {
  const problems: string[] = [];
  const refs = [...new Set(d.inventoryRefs.map((r) => r.trim().toUpperCase()))].filter((r) => knownIds.has(r));
  const text = `${d.subject}\n${d.paragraph}`;
  if (refs.length === 0) problems.push("It cites no real inventory item; every claim about her must rest on one.");
  if (/[—–]/.test(text)) problems.push("Remove the em or en dash.");
  if (/hope (this|the|my) (e-?mail|message|note) finds you/i.test(text)) problems.push('Remove "I hope this email finds you well".');
  if (/\bpassionate\b/i.test(text)) problems.push('Remove "passionate".');
  if (/^\s*(dear|hi|hello)\b/i.test(d.paragraph)) problems.push("Leave out the greeting; the app adds it.");
  if (/\b(regards|sincerely|yours (truly|faithfully))\b/i.test(d.paragraph)) problems.push("Leave out the sign-off; the app adds it.");
  if (kind === "follow_up" && /(haven'?t heard|didn'?t hear|no response|just (following|checking) up|bump(ing)? this|as per my (last|previous))/i.test(d.paragraph)) {
    problems.push("Don't guilt-trip or say you're just following up; add something new instead.");
  }
  const n = words(d.paragraph);
  const { min, max } = LIMITS[kind];
  if (n < min || n > max) problems.push(`Make it ${min} to ${max} words (it is ${n}).`);
  if (!d.subject.trim() || d.subject.length > 70) problems.push("The subject must be 1 to 70 characters.");
  return { refs, problems };
}

/** The full text of the cited items, for the critic. */
export function citedItems(markdown: string, refs: string[]): string {
  const lines = markdown.split(/\r?\n/);
  return refs
    .map((id) => lines.find((l) => new RegExp(`^[\\s\\-*•]*(\\*\\*)?${id.replace(/-/g, "\\-")}(\\*\\*)?[\\s:]`).test(l))?.replace(/^\s*(?:[-•]|\*(?!\*))\s*/, "") ?? `${id} (not found)`)
    .join("\n");
}

/** Her name, from "# Inventory: Name" or "Inventory: Name". */
export function senderName(inv: Inventory): string | null {
  const m = inv.markdown.match(/^(?:#\s*)?Inventory:\s*(.+)$/m);
  return m ? m[1].trim() : null;
}

function describe(r: Recipient): string {
  return [
    `Name: ${r.name}`,
    r.role && `Role: ${r.role}`,
    r.org && `Organisation: ${r.org}`,
    `Type: ${r.arena === "legal_tech" ? "legal-tech founder" : "law firm lawyer"}`,
    r.focus && `Team / focus: ${r.focus}`,
    r.hook && `Their work: ${r.hook}`,
    r.closeness && `Why she is close to their work: ${r.closeness}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export type Written = { subject: string; paragraph: string; refs: string[] };

export async function writeParagraph(
  deps: { llm: Llm; inventory: Inventory },
  r: Recipient,
  kind: Kind,
  earlier: { subject: string; body: string } | null,
): Promise<Written> {
  const ids = parseInventoryIds(deps.inventory.markdown);
  const [writerSystem, criticSystem] = await Promise.all([prompt("writer"), prompt("critic")]);
  let problems: string[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    const draft = await deps.llm.object({
      tier: "draft",
      task: "writer",
      system: writerSystem,
      prompt: [
        `kind: ${kind}`,
        `RECIPIENT\n${describe(r)}`,
        earlier && `EARLIER EMAIL (do not repeat it)\nSubject: ${earlier.subject}\n${earlier.body}`,
        problems.length && `problems:\n- ${problems.join("\n- ")}`,
        `HER INVENTORY\n${deps.inventory.markdown}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      schema: WriterAnswer,
    });
    const checked = checkDraft(draft, kind, ids);
    problems = checked.problems;
    if (problems.length === 0) {
      const review = await deps.llm.object({
        tier: "draft",
        task: "critic",
        system: criticSystem,
        prompt: [
          `kind: ${kind}`,
          `RECIPIENT\n${describe(r)}`,
          `PARAGRAPH\nSubject: ${draft.subject}\n${draft.paragraph}`,
          `CITED ITEMS\n${citedItems(deps.inventory.markdown, checked.refs)}`,
          `HER FULL INVENTORY\n${deps.inventory.markdown}`,
        ].join("\n\n"),
        schema: CriticAnswer,
      });
      if (review.approved && review.problems.length === 0) {
        return { subject: draft.subject.trim(), paragraph: draft.paragraph.trim(), refs: checked.refs };
      }
      problems = review.problems.length ? review.problems : ["The reviewer did not approve it."];
    }
  }
  throw new DraftRejectedError(problems);
}

export const OPT_OUT = "If you'd rather I didn't follow up, just reply and say so.";

/** The whole email around the paragraph. Nothing here comes from the model. */
export function assembleEmail(o: {
  recipient: Recipient;
  paragraph: string;
  kind: Kind;
  signature: string;
  fallbackName: string | null;
  hasCv: boolean;
}): string {
  const first = o.recipient.name.trim().split(/\s+/)[0];
  const greeting = o.recipient.arena === "legal_tech" ? `Hi ${first},` : `Dear ${o.recipient.name.trim()},`;
  const sign = o.signature.trim() || o.fallbackName || "";
  return [
    greeting,
    o.paragraph.trim(),
    o.kind === "first" && o.hasCv ? "I have attached my CV for your reference." : null,
    `Kind regards,${sign ? `\n${sign}` : ""}`,
    OPT_OUT,
  ]
    .filter(Boolean)
    .join("\n\n");
}
