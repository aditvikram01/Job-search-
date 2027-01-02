/**
 * Her CV, stored in Postgres (see the `files` table for why not Blob).
 * Uploading a new one keeps the old versions and makes the new one active.
 */
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { files, settings } from "@/lib/db/schema";

export const MAX_CV_BYTES = 3 * 1024 * 1024;

export type CvInfo = { id: string; filename: string; size: number; createdAt: Date };

/** A PDF starts with "%PDF-". Checked on the bytes, not the file name. */
export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 4 && Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";
}

export async function saveCv(db: Db, f: { filename: string; bytes: Buffer; uploadedBy: string }): Promise<CvInfo> {
  return db.transaction(async (tx) => {
    await tx.update(files).set({ active: false }).where(and(eq(files.kind, "cv"), eq(files.active, true)));
    const [row] = await tx
      .insert(files)
      .values({
        kind: "cv",
        filename: f.filename,
        mimeType: "application/pdf",
        size: f.bytes.length,
        data: f.bytes,
        active: true,
        uploadedBy: f.uploadedBy,
      })
      .returning({ id: files.id, filename: files.filename, size: files.size, createdAt: files.createdAt });
    return row;
  });
}

export async function activeCvInfo(db: Db): Promise<CvInfo | null> {
  const [row] = await db
    .select({ id: files.id, filename: files.filename, size: files.size, createdAt: files.createdAt })
    .from(files)
    .where(and(eq(files.kind, "cv"), eq(files.active, true)))
    .orderBy(desc(files.createdAt))
    .limit(1);
  return row ?? null;
}

export async function activeCv(db: Db): Promise<{ filename: string; data: Buffer } | null> {
  const [row] = await db
    .select({ filename: files.filename, data: files.data })
    .from(files)
    .where(and(eq(files.kind, "cv"), eq(files.active, true)))
    .orderBy(desc(files.createdAt))
    .limit(1);
  return row ?? null;
}

export const SIGNATURE_KEY = "signature";

export async function getSignature(db: Db): Promise<string> {
  const [row] = await db.select().from(settings).where(eq(settings.key, SIGNATURE_KEY)).limit(1);
  return ((row?.value as { text?: string } | undefined)?.text ?? "").trim();
}

export async function setSignature(db: Db, text: string): Promise<void> {
  const value = { text: text.trim() };
  await db.insert(settings).values({ key: SIGNATURE_KEY, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}
