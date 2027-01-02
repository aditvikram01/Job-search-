import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/require";
import { googleClient } from "@/lib/gmail/accounts";
import { authUrl } from "@/lib/integrations/gmail";

const STATE_COOKIE = "gmail_oauth_state";

/** Starts "Connect Gmail": drafts-only permission (gmail.compose). */
export async function GET(req: Request) {
  try {
    await requireUser();
  } catch {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  const url = new URL(req.url);
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/gmail",
    maxAge: 600,
  });
  return NextResponse.redirect(
    authUrl({
      clientId: googleClient().clientId,
      redirectUri: `${url.origin}/api/gmail/callback`,
      state,
      loginHint: url.searchParams.get("hint") ?? undefined,
    }),
  );
}
