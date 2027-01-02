/**
 * Step 2 (CLAUDE.md section 15, decision 1): Draft mail / Draft follow-up
 * with fake Gmail and a fake LLM, real Postgres.
 *   TEST_DATABASE_URL=postgres://... npm test
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { saveConnection } from "@/lib/gmail/accounts";
import { GmailReconnectError } from "@/lib/integrations/gmail";
import type { Llm, LlmRequest } from "@/lib/integrations/llm";
import { DraftBlockedError, draftFor } from "@/lib/outreach/drafts";
import { DraftRejectedError } from "@/lib/outreach/writer";
import { saveCv, setSignature } from "@/lib/profile/cv";
import { buildInventory } from "@/lib/profile/inventory";

const url = process.env.TEST_DATABASE_URL;
const words = (n: number, w = "telecom") => Array.from({ length: n }, () => w).join(" ");

// ---- fake Gmail ----
type Sent = { raw: string; threadId?: string };
function fakeGoogle() {
  const drafts: Sent[] = [];
  const live = new Set<string>();
  let tokenStatus = 200;
  const fetcher = async (u: string | URL | Request, init?: RequestInit) => {
    const s = String(u);
    if (s.startsWith("https://oauth2.googleapis.com/token")) {
      return tokenStatus === 200
        ? new Response(JSON.stringify({ access_token: "at" }), { status: 200 })
        : new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    }
    if (s.endsWith("/drafts") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { message: Sent };
      drafts.push(body.message);
      const n = drafts.length;
      live.add(`d${n}`);
      return new Response(JSON.stringify({ id: `d${n}`, message: { id: `m${n}`, threadId: body.message.threadId ?? "t1" } }), { status: 200 });
    }
    const m = s.match(/\/drafts\/([^?]+)/);
    if (m) return new Response("{}", { status: live.has(m[1]) ? 200 : 404 });
    return new Response("not found", { status: 404 });
  };
  return {
    fetcher,
    drafts,
    mime: (i: number) => Buffer.from(drafts[i].raw, "base64url").toString("utf8"),
    send: (draftId: string) => live.delete(draftId), // she pressed Send
    expire: () => (tokenStatus = 400),
  };
}

// ---- fake LLM ----
function fakeLlm(opts: { criticApproves?: boolean } = {}) {
  const calls: string[] = [];
  const llm: Llm = {
    async object<T>(req: LlmRequest<T>): Promise<T> {
      calls.push(req.task);
      const followUp = req.prompt.startsWith("kind: follow_up");
      if (req.task === "writer") {
        return {
          subject: "Telecom licensing: internship enquiry",
          paragraph: followUp ? `Since writing, I also researched intermediary liability. ${words(30)}` : `Your work on telecom licensing is close to mine. ${words(80)}`,
          inventoryRefs: ["EX-EX-1", "EX-GHOST-1"],
        } as T;
      }
      return (opts.criticApproves === false ? { approved: false, problems: ["Claims she led the matter; the item says researched."] } : { approved: true, problems: [] }) as T;
    },
  };
  return { llm, calls };
}

describe.skipIf(!url)("Draft mail / Draft follow-up", () => {
  let pool: Pool;
  let db: Db;
  const inventory = buildInventory(readFileSync("profile.example/inventory.md", "utf8"), "file");
  const now = () => new Date("2027-01-02T05:00:00Z");

  beforeAll(async () => {
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.AUTH_GOOGLE_ID = "cid";
    process.env.AUTH_GOOGLE_SECRET = "secret";
    pool = new Pool({ connectionString: url });
    db = drizzle(pool, { schema }) as unknown as Db;
    await migrate(db, { migrationsFolder: "drizzle" });
  });
  afterAll(async () => pool?.end());

  let personId: string;
  beforeEach(async () => {
    await db.execute(
      sql`truncate people, organizations, emails, sequences, touches, suppression, sender_accounts, files, settings restart identity cascade`,
    );
    const [org] = await db.insert(schema.organizations).values({ name: "Example Law LLP", nameKey: "example law", type: "law_firm", domain: "examplelaw.in" }).returning();
    const [p] = await db
      .insert(schema.people)
      .values({ orgId: org.id, name: "Asha Rao", role: "Partner, TMT", arena: "tech_law", hook: "Advises on telecom licensing", dedupeKey: "asha rao|examplelaw.in" })
      .returning();
    personId = p.id;
    await db.insert(schema.emails).values({ personId, address: "asha.rao@examplelaw.in", status: "found", sourceUrl: "https://www.examplelaw.in/tmt" });
    await saveConnection(db, { ownerEmail: "her@uni.in", email: "her@uni.in", refreshToken: "rt" });
    await saveCv(db, { filename: "Example CV.pdf", bytes: Buffer.from("%PDF-1.4 fake"), uploadedBy: "her@uni.in" });
    await setSignature(db, "Example Student\nENLU");
  });

  const stage = async () => (await db.select({ s: schema.people.stage }).from(schema.people).where(eq(schema.people.id, personId)))[0].s;

  it("drafts the first email with her CV, records it, and moves Status to Draft ready", async () => {
    const g = fakeGoogle();
    const { llm, calls } = fakeLlm();
    const r = await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first");

    expect(r).toMatchObject({ reused: false, to: "asha.rao@examplelaw.in", subject: "Telecom licensing: internship enquiry" });
    expect(r.url).toBe("https://mail.google.com/mail/u/?authuser=her%40uni.in#drafts?compose=m1");
    expect(r.warning).toBeUndefined();
    expect(calls).toEqual(["writer", "critic"]);

    const mime = g.mime(0);
    expect(mime).toContain("To: Asha Rao <asha.rao@examplelaw.in>");
    expect(mime).toContain('filename="Example CV.pdf"');
    expect(g.drafts[0].threadId).toBeUndefined();

    const [t] = await db.select().from(schema.touches);
    expect(t).toMatchObject({ kind: "first", n: 1, status: "drafted", gmailDraftId: "d1", gmailThreadId: "t1", inventoryRefs: ["EX-EX-1"] });
    expect(t.body).toMatch(/^Dear Asha Rao,\n\nYour work on telecom licensing/);
    expect(t.body).toContain("I have attached my CV for your reference.\n\nKind regards,\nExample Student\nENLU");
    expect(await stage()).toBe("drafted");
  });

  it("reopens the same draft instead of making a duplicate", async () => {
    const g = fakeGoogle();
    const { llm, calls } = fakeLlm();
    await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first");
    const again = await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first");
    expect(again.reused).toBe(true);
    expect(g.drafts).toHaveLength(1);
    expect(calls).toEqual(["writer", "critic"]); // no second AI call
  });

  it("after she sends it, a follow-up goes in the same thread as a reply", async () => {
    const g = fakeGoogle();
    const { llm } = fakeLlm();
    await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first");
    g.send("d1");

    await expect(draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first")).rejects.toThrow(/no longer in Gmail drafts/);

    const f = await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "follow_up");
    expect(f.subject).toBe("Re: Telecom licensing: internship enquiry");
    expect(g.drafts[1].threadId).toBe("t1");
    const [first, follow] = await db.select().from(schema.touches).orderBy(schema.touches.n);
    const mime = g.mime(1);
    expect(mime).toContain(`In-Reply-To: ${first.rfcMessageId}`);
    expect(mime).not.toContain("filename=");
    expect(follow).toMatchObject({ kind: "follow_up", n: 2, gmailThreadId: "t1" });
    expect(follow.body).not.toContain("attached my CV");
    expect(await stage()).toBe("following_up");
  });

  it("fails closed: no draft when the critic keeps rejecting", async () => {
    const g = fakeGoogle();
    const { llm, calls } = fakeLlm({ criticApproves: false });
    const err = await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first").catch((e) => e);
    expect(err).toBeInstanceOf(DraftRejectedError);
    expect(err.problems).toEqual(["Claims she led the matter; the item says researched."]);
    expect(calls).toEqual(["writer", "critic", "writer", "critic"]);
    expect(g.drafts).toHaveLength(0);
    expect(await db.select().from(schema.touches)).toHaveLength(0);
  });

  it("refuses do-not-contact, suppressed, no-CV and no-email cases before any AI call", async () => {
    const g = fakeGoogle();
    const { llm, calls } = fakeLlm();
    const run = () => draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first");

    await db.update(schema.people).set({ stage: "do_not_contact" }).where(eq(schema.people.id, personId));
    await expect(run()).rejects.toThrow(/Do not contact/);
    await db.update(schema.people).set({ stage: "new" }).where(eq(schema.people.id, personId));

    await db.insert(schema.suppression).values({ address: "asha.rao@examplelaw.in", reason: "asked not to be contacted" });
    await expect(run()).rejects.toThrow(/asked not to be contacted/);
    await db.delete(schema.suppression);

    await db.update(schema.files).set({ active: false });
    await expect(run()).rejects.toThrow(/Upload her CV/);
    await db.update(schema.files).set({ active: true });

    await db.delete(schema.emails);
    await expect(run()).rejects.toBeInstanceOf(DraftBlockedError);
    expect(calls).toEqual([]);
    expect(g.drafts).toHaveLength(0);
  });

  it("warns when the address was only guessed, and asks to reconnect when Google access expired", async () => {
    const g = fakeGoogle();
    const { llm } = fakeLlm();
    await db.update(schema.emails).set({ status: "pattern" });
    const r = await draftFor({ db, llm, inventory, fetcher: g.fetcher, now }, personId, "first");
    expect(r.warning).toMatch(/guessed from the firm's email pattern/);

    const g2 = fakeGoogle();
    g2.expire();
    await db.delete(schema.touches);
    await expect(draftFor({ db, llm, inventory, fetcher: g2.fetcher, now }, personId, "first")).rejects.toBeInstanceOf(GmailReconnectError);
    const [acct] = await db.select().from(schema.senderAccounts);
    expect(acct.status).toBe("needs_reconnect");
  });

  it("stores the Gmail permission only encrypted", async () => {
    const [acct] = await db.select().from(schema.senderAccounts);
    expect(acct.encryptedRefreshToken).toMatch(/^v1\./);
    expect(acct.encryptedRefreshToken).not.toContain("rt.");
  });
});
