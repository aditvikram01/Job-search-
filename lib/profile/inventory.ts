/**
 * Her inventory (CLAUDE.md rule 3) lives in the settings table under
 * "inventory" so it can be edited in the app. Locally, profile/inventory.md
 * is used when the database has none. It is never committed (rule 7).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { normName, normOrg } from "@/lib/roster/normalize";

export type WorkedWith = { name: string; firm: string; team: string; when: string };
export type Inventory = {
  markdown: string;
  workedWith: WorkedWith[];
  alumniSignals: string[];
  source: "database" | "file";
};

export const INVENTORY_KEY = "inventory";

/**
 * Rows of the "People she has worked with" table. Accepts the markdown table
 * and also a table copied from a rendered preview (cells separated by tabs
 * or runs of spaces, no "|" and no "##").
 */
export function parseWorkedWith(markdown: string): WorkedWith[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /people she has worked with/i.test(l));
  if (start < 0) return [];
  const rows: WorkedWith[] = [];
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#{1,6}\s/.test(line) || /^alumni signal/i.test(line)) break;
    const cells = line.includes("|")
      ? line
          .split("|")
          .map((c) => c.trim())
          .filter((c, i, all) => !(c === "" && (i === 0 || i === all.length - 1)))
      : line.split(/\t|\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (cells.length < 2) {
      if (rows.length) break; // the table has ended
      continue; // text before the table
    }
    if (cells.every((c) => /^:?-{2,}:?$/.test(c)) || /^person$/i.test(cells[0])) continue;
    rows.push({ name: cells[0], firm: cells[1] ?? "", team: cells[2] ?? "", when: cells[3] ?? "" });
  }
  return rows;
}

/**
 * Every item ID in the inventory, like EX-TRI-8, AC-01 or EX-ISAIL-1, with or
 * without the **bold** markers (a copied preview drops them). Only IDs that
 * start a line or a list item count, so IDs mentioned in prose don't.
 */
export function parseInventoryIds(markdown: string): Set<string> {
  const re = /^[ \t]*(?:[-*•][ \t]*)?(?:\*\*)?([A-Z]{2,6}(?:-[A-Z]+)*-\d+)(?:\*\*)?[ \t:]/gm;
  return new Set([...markdown.matchAll(re)].map((m) => m[1]));
}

/** The quoted phrases on the "Alumni signal" line. */
export function parseAlumniSignals(markdown: string): string[] {
  const line = markdown.split("\n").find((l) => /alumni signal/i.test(l));
  const quoted = line ? [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
  return quoted.length ? quoted : ["Rajiv Gandhi National University of Law", "RGNUL"];
}

export function buildInventory(markdown: string, source: Inventory["source"]): Inventory {
  return { markdown, workedWith: parseWorkedWith(markdown), alumniSignals: parseAlumniSignals(markdown), source };
}

export async function loadInventory(db: Db): Promise<Inventory | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, INVENTORY_KEY)).limit(1);
  const value = row?.value as { markdown?: string } | undefined;
  if (value?.markdown) return buildInventory(value.markdown, "database");
  try {
    const md = await readFile(path.join(process.cwd(), "profile", "inventory.md"), "utf8");
    return buildInventory(md, "file");
  } catch {
    return null;
  }
}

export type WarmMatch = { warmType: "worked_with" | "alumni_unverified"; note: string } | null;

/**
 * Worked-with: same person name (honorifics ignored); the firm must also
 * match when both are known, so a namesake elsewhere isn't flagged.
 * Alumni: an alumni phrase in public text about them, unconfirmed until she says so.
 */
export function matchWarm(
  inv: Inventory | null,
  person: { name: string; orgName?: string | null },
  evidenceText = "",
): WarmMatch {
  if (!inv) return null;
  const n = normName(person.name);
  for (const w of inv.workedWith) {
    if (normName(w.name) !== n) continue;
    const firmKnown = w.firm && person.orgName;
    const firmMatch =
      !firmKnown ||
      normOrg(w.firm).split(" ")[0] === normOrg(person.orgName!).split(" ")[0] ||
      normOrg(w.firm).includes(normOrg(person.orgName!)) ||
      normOrg(person.orgName!).includes(normOrg(w.firm).split(",")[0]);
    if (firmMatch) {
      return { warmType: "worked_with", note: [w.team, w.when].filter(Boolean).join(", ") };
    }
  }
  const text = evidenceText.toLowerCase();
  const signal = inv.alumniSignals.find((s) => text.includes(s.toLowerCase()));
  if (signal) return { warmType: "alumni_unverified", note: `Public profile mentions "${signal}". Confirm before saying so.` };
  return null;
}
