/**
 * Private, revocable link for =IMPORTDATA() in Google Sheets (CLAUDE.md
 * section 15, decision 2). Google's servers fetch it without a login, so the
 * token in the URL is the only key: anyone holding the link can read the
 * sheet. Off until she turns it on; "Reset link" invalidates the old one.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { settings } from "@/lib/db/schema";

export const SHEET_LINK_KEY = "sheet_link";

type LinkValue = { token: string; createdAt: string };

export async function getSheetToken(db: Db): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, SHEET_LINK_KEY)).limit(1);
  return (row?.value as LinkValue | undefined)?.token ?? null;
}

export async function createSheetToken(db: Db): Promise<string> {
  const value: LinkValue = { token: randomBytes(24).toString("base64url"), createdAt: new Date().toISOString() };
  await db.insert(settings).values({ key: SHEET_LINK_KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  return value.token;
}

export async function deleteSheetToken(db: Db): Promise<void> {
  await db.delete(settings).where(eq(settings.key, SHEET_LINK_KEY));
}

export function tokensMatch(given: string | null, expected: string | null): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
