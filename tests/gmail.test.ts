import { describe, expect, it } from "vitest";
import {
  authUrl,
  buildMime,
  createDraft,
  decodeIdToken,
  draftExists,
  encodeHeader,
  exchangeCode,
  GMAIL_SCOPE,
  GmailError,
  GmailReconnectError,
  gmailDraftUrl,
} from "@/lib/integrations/gmail";

const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const idToken = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

describe("Gmail connect", () => {
  it("asks for drafts only, offline, with a fresh consent and the state", () => {
    const u = new URL(authUrl({ clientId: "cid", redirectUri: "https://app/api/gmail/callback", state: "s1", loginHint: "a@b.in" }));
    expect(u.searchParams.get("scope")).toBe(`openid email ${GMAIL_SCOPE}`);
    expect(u.searchParams.get("scope")).not.toMatch(/gmail\.(send|readonly|modify)/);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ access_type: "offline", prompt: "consent", state: "s1", login_hint: "a@b.in" });
  });

  it("exchanges the code for a refresh token and the account email", async () => {
    const r = await exchangeCode(
      { code: "c", redirectUri: "r", clientId: "i", clientSecret: "s" },
      json(200, { refresh_token: "rt", id_token: idToken({ email: "Student@Uni.example", email_verified: true }), scope: `openid ${GMAIL_SCOPE}` }),
    );
    expect(r).toEqual({ refreshToken: "rt", email: "student@uni.example", scopes: ["openid", GMAIL_SCOPE] });
  });

  it("turns an expired grant into a reconnect message", async () => {
    await expect(exchangeCode({ code: "c", redirectUri: "r", clientId: "i", clientSecret: "s" }, json(400, { error: "invalid_grant" }))).rejects.toBeInstanceOf(
      GmailReconnectError,
    );
  });

  it("reads the id_token payload safely", () => {
    expect(decodeIdToken(idToken({ email: "x@y.in" }))).toEqual({ email: "x@y.in" });
    expect(decodeIdToken("garbage")).toEqual({});
    expect(decodeIdToken(undefined)).toEqual({});
  });
});

describe("MIME", () => {
  const pdf = Buffer.from("%PDF-1.4 fake cv");
  const mime = buildMime(
    {
      to: "Asha Rao <asha.rao@examplelaw.in>",
      subject: "Telecom licensing: internship enquiry",
      text: "Dear Asha Rao,\n\nHello.",
      messageId: "<m1@outreach-desk.app>",
      inReplyTo: "<m0@outreach-desk.app>",
      references: "<m0@outreach-desk.app>",
      attachment: { filename: "Student CV.pdf", contentType: "application/pdf", data: pdf },
    },
    "BOUNDARY",
  );

  it("has the headers a reply needs", () => {
    expect(mime).toContain("To: Asha Rao <asha.rao@examplelaw.in>\r\n");
    expect(mime).toContain("Message-ID: <m1@outreach-desk.app>\r\n");
    expect(mime).toContain("In-Reply-To: <m0@outreach-desk.app>\r\n");
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="BOUNDARY"');
  });

  it("carries the text and the CV intact", () => {
    const parts = mime.split("--BOUNDARY");
    const body = parts[1].split("\r\n\r\n")[1].replace(/\r\n/g, "");
    expect(Buffer.from(body, "base64").toString("utf8")).toBe("Dear Asha Rao,\r\n\r\nHello.");
    expect(parts[2]).toContain('filename="Student CV.pdf"');
    const att = parts[2].split("\r\n\r\n")[1].replace(/\r\n/g, "");
    expect(Buffer.from(att, "base64").equals(pdf)).toBe(true);
  });

  it("encodes non-ASCII subjects and strips header line breaks", () => {
    expect(encodeHeader("Plain subject")).toBe("Plain subject");
    expect(encodeHeader("Café law")).toBe(`=?UTF-8?B?${Buffer.from("Café law").toString("base64")}?=`);
    const evil = buildMime({ to: "a@b.in\r\nBcc: spy@evil.com", subject: "x\r\nBcc: spy@evil.com", text: "t", messageId: "<m@x>" });
    expect(evil).not.toMatch(/\r\nBcc:/);
  });
});

describe("drafts API", () => {
  it("sends the message as base64url with the thread", async () => {
    let sent: { message: { raw: string; threadId?: string } } | undefined;
    const fetcher = async (_u: string | URL | Request, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "d1", message: { id: "m1", threadId: "t1" } }), { status: 200 });
    };
    expect(await createDraft("tok", "To: a@b.in\r\n\r\nhi", "t0", fetcher)).toEqual({ draftId: "d1", messageId: "m1", threadId: "t1" });
    expect(Buffer.from(sent!.message.raw, "base64url").toString()).toBe("To: a@b.in\r\n\r\nhi");
    expect(sent!.message.threadId).toBe("t0");
  });

  it("explains a 403 (e.g. a university admin blocking outside apps) and asks to reconnect on 401", async () => {
    await expect(createDraft("tok", "x", null, json(403, { error: { message: "Access denied" } }))).rejects.toThrow(/admin may block/);
    await expect(createDraft("tok", "x", null, json(401, {}))).rejects.toBeInstanceOf(GmailReconnectError);
    await expect(createDraft("tok", "x", null, json(500, {}))).rejects.toBeInstanceOf(GmailError);
  });

  it("knows when a draft is gone (sent or deleted)", async () => {
    expect(await draftExists("tok", "d1", json(200, {}))).toBe(true);
    expect(await draftExists("tok", "d1", json(404, {}))).toBe(false);
  });

  it("opens the draft in the right account", () => {
    expect(gmailDraftUrl("student@uni.example", "m1")).toBe("https://mail.google.com/mail/u/?authuser=student%40uni.example#drafts?compose=m1");
  });
});
