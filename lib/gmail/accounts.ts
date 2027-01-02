/**
 * Her connected Gmail accounts (sender_accounts). Refresh tokens are stored
 * only encrypted (lib/crypto.ts). An expired grant flips the account to
 * "needs_reconnect" so the app says so instead of failing silently.
 */
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import type { Db } from "@/lib/db";
import { senderAccounts } from "@/lib/db/schema";
import type { Fetcher } from "@/lib/integrations/extract";
import { GmailReconnectError, refreshAccessToken } from "@/lib/integrations/gmail";

export type SenderAccount = typeof senderAccounts.$inferSelect;

export function googleClient(env: NodeJS.ProcessEnv = process.env) {
  const clientId = env.AUTH_GOOGLE_ID;
  const clientSecret = env.AUTH_GOOGLE_SECRET;
  if (!clientId || !clientSecret) throw new Error("AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET must be set.");
  return { clientId, clientSecret };
}

export async function saveConnection(db: Db, o: { ownerEmail: string; email: string; refreshToken: string }) {
  const encrypted = encryptSecret(o.refreshToken);
  const [hasDefault] = await db
    .select({ id: senderAccounts.id })
    .from(senderAccounts)
    .where(and(eq(senderAccounts.isDefault, true), ne(senderAccounts.status, "removed")))
    .limit(1);
  const [row] = await db
    .insert(senderAccounts)
    .values({
      ownerEmail: o.ownerEmail,
      email: o.email,
      encryptedRefreshToken: encrypted,
      status: "connected",
      isDefault: !hasDefault,
    })
    .onConflictDoUpdate({
      target: senderAccounts.email,
      set: { encryptedRefreshToken: encrypted, status: "connected", ownerEmail: o.ownerEmail, connectedAt: new Date() },
    })
    .returning();
  if (!row.isDefault && !hasDefault) await setDefault(db, row.id);
  return row;
}

export async function listAccounts(db: Db): Promise<SenderAccount[]> {
  return db
    .select()
    .from(senderAccounts)
    .where(ne(senderAccounts.status, "removed"))
    .orderBy(desc(senderAccounts.isDefault), asc(senderAccounts.email));
}

export async function defaultAccount(db: Db): Promise<SenderAccount | null> {
  const [row] = await listAccounts(db);
  return row ?? null;
}

export async function setDefault(db: Db, id: string) {
  await db.transaction(async (tx) => {
    await tx.update(senderAccounts).set({ isDefault: false }).where(eq(senderAccounts.isDefault, true));
    await tx.update(senderAccounts).set({ isDefault: true }).where(eq(senderAccounts.id, id));
  });
}

/** Forget an account: the stored permission is wiped, not just hidden. */
export async function removeAccount(db: Db, id: string) {
  const [row] = await db
    .update(senderAccounts)
    .set({ status: "removed", encryptedRefreshToken: null, isDefault: false })
    .where(eq(senderAccounts.id, id))
    .returning();
  if (row) {
    const [next] = await listAccounts(db);
    if (next && !next.isDefault) await setDefault(db, next.id);
  }
}

export async function accessTokenFor(db: Db, account: SenderAccount, fetcher: Fetcher = fetch): Promise<string> {
  if (account.status !== "connected" || !account.encryptedRefreshToken) {
    throw new GmailReconnectError(`Gmail for ${account.email} needs reconnecting in Settings.`);
  }
  try {
    return await refreshAccessToken({ refreshToken: decryptSecret(account.encryptedRefreshToken), ...googleClient() }, fetcher);
  } catch (e) {
    if (e instanceof GmailReconnectError) {
      await db.update(senderAccounts).set({ status: "needs_reconnect" }).where(eq(senderAccounts.id, account.id));
      throw new GmailReconnectError(`Gmail access for ${account.email} has expired. Reconnect it in Settings.`);
    }
    throw e;
  }
}
