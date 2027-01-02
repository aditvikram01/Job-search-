/**
 * "Draft mail" and "Draft follow-up" (CLAUDE.md section 15, decision 1): make
 * a Gmail draft she reviews and sends herself. The app never sends.
 */
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { people, sequences, suppression, touches } from "@/lib/db/schema";
import { accessTokenFor, defaultAccount } from "@/lib/gmail/accounts";
import type { Fetcher } from "@/lib/integrations/extract";
import { buildMime, createDraft, draftExists, gmailDraftUrl, newMessageId } from "@/lib/integrations/gmail";
import type { Llm } from "@/lib/integrations/llm";
import { activeCv, getSignature } from "@/lib/profile/cv";
import type { Inventory } from "@/lib/profile/inventory";
import { getPerson } from "@/lib/roster/queries";
import { assembleEmail, senderName, writeParagraph, type Kind } from "./writer";

export class DraftBlockedError extends Error {}

export type DraftResult = {
  url: string;
  reused: boolean;
  to: string;
  subject: string;
  /** Something she must check before pressing Send. */
  warning?: string;
};

export type DraftDeps = { db: Db; llm: Llm; inventory: Inventory | null; fetcher?: Fetcher; now: () => Date };

export async function draftFor(deps: DraftDeps, personId: string, kind: Kind): Promise<DraftResult> {
  const { db } = deps;
  const person = await getPerson(db, personId);
  if (!person) throw new DraftBlockedError("This person is no longer on the list.");

  // Rule 6: never contact someone who asked not to be.
  if (person.stage === "do_not_contact") throw new DraftBlockedError(`${person.name} is marked "Do not contact".`);
  const email = person.bestEmail;
  if (!email) throw new DraftBlockedError(`There's no email for ${person.name} yet. Add one on their page first.`);
  const [suppressed] = await db
    .select({ id: suppression.id })
    .from(suppression)
    .where(or(eq(suppression.personId, person.id), eq(suppression.address, email.address)))
    .limit(1);
  if (suppressed) throw new DraftBlockedError(`${person.name} asked not to be contacted again.`);

  if (!deps.inventory) throw new DraftBlockedError("Paste her experience (inventory) in Settings first: emails are written only from it.");
  const account = await defaultAccount(db);
  if (!account) throw new DraftBlockedError("Connect Gmail in Settings first.");

  const warning =
    email.status === "pattern"
      ? `${email.address} was guessed from the firm's email pattern. Check it before pressing Send.`
      : email.status === "unknown"
        ? `${email.address} hasn't been checked. Make sure it's right before pressing Send.`
        : undefined;

  const [seq] = await db
    .select()
    .from(sequences)
    .where(eq(sequences.personId, person.id))
    .orderBy(desc(sequences.createdAt))
    .limit(1);
  const history = seq
    ? await db.select().from(touches).where(and(eq(touches.sequenceId, seq.id), eq(touches.channel, "email"))).orderBy(asc(touches.n))
    : [];
  const firstTouch = history.find((t) => t.kind === "first");

  const token = await accessTokenFor(db, account, deps.fetcher);

  // Reopen an unsent draft of this kind instead of making a duplicate.
  const pending = [...history].reverse().find((t) => t.kind === kind && t.status === "drafted" && t.gmailDraftId);
  if (pending?.gmailDraftId && pending.gmailMessageId && (await draftExists(token, pending.gmailDraftId, deps.fetcher))) {
    return { url: gmailDraftUrl(account.email, pending.gmailMessageId), reused: true, to: email.address, subject: pending.subject ?? "", warning };
  }

  if (kind === "first" && firstTouch && firstTouch.status !== "drafted") {
    throw new DraftBlockedError(`The first email to ${person.name} has already been sent. Use "Draft follow-up" instead.`);
  }
  if (kind === "first" && firstTouch?.gmailDraftId) {
    // It was drafted but is no longer in Gmail's drafts: she sent or deleted it.
    throw new DraftBlockedError(
      `The first email to ${person.name} is no longer in Gmail drafts, so it was probably sent. If so, set Status to "Emailed" and use "Draft follow-up".`,
    );
  }
  if (kind === "follow_up" && !firstTouch) throw new DraftBlockedError(`Draft the first email to ${person.name} first.`);

  const cv = kind === "first" ? await activeCv(db) : null;
  if (kind === "first" && !cv) throw new DraftBlockedError("Upload her CV in Settings first: it's attached to every first email.");

  const recipient = {
    name: person.name,
    role: person.role,
    org: person.org?.name ?? null,
    arena: person.arena,
    focus: person.focus,
    hook: person.hook,
    closeness: person.matchReason,
  };
  const earlier = history.length ? history[history.length - 1] : null;
  const written = await writeParagraph(
    { llm: deps.llm, inventory: deps.inventory },
    recipient,
    kind,
    earlier ? { subject: earlier.subject ?? "", body: earlier.body ?? "" } : null,
  );

  const subject =
    kind === "follow_up" && firstTouch?.subject ? `Re: ${firstTouch.subject.replace(/^(re:\s*)+/i, "")}` : written.subject;
  const body = assembleEmail({
    recipient,
    paragraph: written.paragraph,
    kind,
    signature: await getSignature(db),
    fallbackName: senderName(deps.inventory),
    hasCv: Boolean(cv),
  });
  const rfcMessageId = newMessageId();
  const earlierIds = history.map((t) => t.rfcMessageId).filter((x): x is string => Boolean(x));
  const mime = buildMime({
    to: `${person.name} <${email.address}>`,
    subject,
    text: body,
    messageId: rfcMessageId,
    inReplyTo: kind === "follow_up" ? earlierIds[earlierIds.length - 1] : undefined,
    references: kind === "follow_up" && earlierIds.length ? earlierIds.join(" ") : undefined,
    attachment: cv ? { filename: cv.filename, contentType: "application/pdf", data: cv.data } : undefined,
  });
  const created = await createDraft(token, mime, kind === "follow_up" ? (firstTouch?.gmailThreadId ?? null) : null, deps.fetcher);

  const now = deps.now();
  const sequenceId =
    seq?.id ??
    (
      await db
        .insert(sequences)
        .values({ personId: person.id, senderAccountId: account.id, mode: "review", status: "active", startedAt: now })
        .returning({ id: sequences.id })
    )[0].id;
  await db.insert(touches).values({
    sequenceId,
    channel: "email",
    kind,
    n: (history[history.length - 1]?.n ?? 0) + 1,
    scheduledFor: now,
    status: "drafted",
    subject,
    body,
    inventoryRefs: written.refs,
    gmailDraftId: created.draftId,
    gmailMessageId: created.messageId,
    gmailThreadId: created.threadId || firstTouch?.gmailThreadId || null,
    rfcMessageId,
  });
  await db.update(sequences).set({ touchCount: history.length + 1 }).where(eq(sequences.id, sequenceId));

  // Move the sheet's Status along, but never backwards past her own progress.
  const next = kind === "first" ? "drafted" : "following_up";
  const movable = kind === "first" ? ["new", "queued"] : ["new", "queued", "drafted", "sent"];
  await db
    .update(people)
    .set({ stage: next })
    .where(and(eq(people.id, person.id), inArray(people.stage, movable as ("new" | "queued" | "drafted" | "sent")[])));

  return { url: gmailDraftUrl(account.email, created.messageId), reused: false, to: email.address, subject, warning };
}
