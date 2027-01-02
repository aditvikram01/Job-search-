/**
 * Gmail drafts (CLAUDE.md section 15, decision 1): the app creates drafts and
 * she sends them. Scope `gmail.compose` only: no sending by the app, no
 * reading her inbox. Plain fetch against Google's OAuth and Gmail REST APIs.
 */
import { randomBytes } from "node:crypto";
import type { Fetcher } from "./extract";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
const SCOPES = ["openid", "email", GMAIL_SCOPE].join(" ");

export class GmailReconnectError extends Error {}
export class GmailError extends Error {}

export function authUrl(o: { clientId: string; redirectUri: string; state: string; loginHint?: string }): string {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", o.clientId);
  u.searchParams.set("redirect_uri", o.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", SCOPES);
  // offline + consent: Google returns a refresh token every time.
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("state", o.state);
  if (o.loginHint) u.searchParams.set("login_hint", o.loginHint);
  return u.toString();
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function tokenRequest(params: Record<string, string>, fetcher: Fetcher): Promise<TokenResponse> {
  const res = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || body.error) {
    if (body.error === "invalid_grant") {
      throw new GmailReconnectError("Gmail access has expired or was removed. Reconnect Gmail in Settings.");
    }
    throw new GmailError(`Google refused the request (${body.error ?? res.status}${body.error_description ? `: ${body.error_description}` : ""}).`);
  }
  return body;
}

export async function exchangeCode(
  o: { code: string; redirectUri: string; clientId: string; clientSecret: string },
  fetcher: Fetcher = fetch,
): Promise<{ refreshToken: string; email: string; scopes: string[] }> {
  const t = await tokenRequest(
    {
      code: o.code,
      client_id: o.clientId,
      client_secret: o.clientSecret,
      redirect_uri: o.redirectUri,
      grant_type: "authorization_code",
    },
    fetcher,
  );
  if (!t.refresh_token) throw new GmailError("Google didn't return a long-lived permission. Try connecting again.");
  const claims = decodeIdToken(t.id_token);
  if (!claims.email || claims.email_verified === false) throw new GmailError("Google didn't confirm the account's email address.");
  return { refreshToken: t.refresh_token, email: claims.email.toLowerCase(), scopes: (t.scope ?? "").split(" ") };
}

/**
 * The id_token comes straight from Google's token endpoint over TLS in
 * exchange for our client secret, so its payload can be read without
 * re-verifying the signature.
 */
export function decodeIdToken(idToken: string | undefined): { email?: string; email_verified?: boolean } {
  const payload = idToken?.split(".")[1];
  if (!payload) return {};
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

export async function refreshAccessToken(
  o: { refreshToken: string; clientId: string; clientSecret: string },
  fetcher: Fetcher = fetch,
): Promise<string> {
  const t = await tokenRequest(
    { refresh_token: o.refreshToken, client_id: o.clientId, client_secret: o.clientSecret, grant_type: "refresh_token" },
    fetcher,
  );
  if (!t.access_token) throw new GmailError("Google didn't return an access token.");
  return t.access_token;
}

// ---------- MIME ----------

export type Attachment = { filename: string; contentType: string; data: Buffer };

export type MimeMessage = {
  from?: string;
  to: string;
  subject: string;
  text: string;
  messageId: string; // "<...@...>"
  inReplyTo?: string;
  references?: string;
  attachment?: Attachment;
};

/** RFC 2047 for non-ASCII header values. */
export function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ");
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function wrap76(b64: string): string {
  return b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

/** Header values must never carry line breaks (header injection). */
function headerSafe(v: string): string {
  return v.replace(/[\r\n]+/g, " ").trim();
}

export function newMessageId(): string {
  return `<outreach-${randomBytes(12).toString("hex")}@outreach-desk.app>`;
}

export function buildMime(m: MimeMessage, boundary = `od-${randomBytes(12).toString("hex")}`): string {
  const headers = [
    m.from ? `From: ${headerSafe(m.from)}` : null,
    `To: ${headerSafe(m.to)}`,
    `Subject: ${encodeHeader(m.subject)}`,
    `Message-ID: ${headerSafe(m.messageId)}`,
    m.inReplyTo ? `In-Reply-To: ${headerSafe(m.inReplyTo)}` : null,
    m.references ? `References: ${headerSafe(m.references)}` : null,
    "MIME-Version: 1.0",
  ].filter(Boolean) as string[];

  const textPart = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(m.text.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64")),
  ].join("\r\n");

  if (!m.attachment) return [...headers, textPart].join("\r\n");

  const name = encodeHeader(m.attachment.filename).replace(/"/g, "");
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    textPart,
    `--${boundary}`,
    `Content-Type: ${m.attachment.contentType}; name="${name}"`,
    `Content-Disposition: attachment; filename="${name}"`,
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(m.attachment.data.toString("base64")),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

// ---------- Drafts ----------

export type CreatedDraft = { draftId: string; messageId: string; threadId: string };

export async function createDraft(
  accessToken: string,
  mime: string,
  threadId: string | null,
  fetcher: Fetcher = fetch,
): Promise<CreatedDraft> {
  const res = await fetcher("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { raw: Buffer.from(mime, "utf8").toString("base64url"), ...(threadId ? { threadId } : {}) } }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    id?: string;
    message?: { id?: string; threadId?: string };
    error?: { message?: string; status?: string };
  };
  if (res.status === 401) throw new GmailReconnectError("Gmail access has expired. Reconnect Gmail in Settings.");
  if (res.status === 403) {
    throw new GmailError(
      `Gmail refused to create the draft (${body.error?.message ?? "permission denied"}). If this is a university account, its admin may block outside apps.`,
    );
  }
  if (!res.ok || !body.id || !body.message?.id) throw new GmailError(`Gmail couldn't create the draft (${body.error?.message ?? res.status}).`);
  return { draftId: body.id, messageId: body.message.id, threadId: body.message.threadId ?? "" };
}

/** Is the draft still there? Gone means she sent it or deleted it. */
export async function draftExists(accessToken: string, draftId: string, fetcher: Fetcher = fetch): Promise<boolean> {
  const res = await fetcher(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}?format=minimal`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) return false;
  if (res.status === 401) throw new GmailReconnectError("Gmail access has expired. Reconnect Gmail in Settings.");
  return res.ok;
}

/** Opens the draft in Gmail, in the right account if she has several. */
export function gmailDraftUrl(accountEmail: string, messageId: string): string {
  return `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(accountEmail)}#drafts?compose=${encodeURIComponent(messageId)}`;
}
