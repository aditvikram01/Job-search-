import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { googleClient, saveConnection } from "@/lib/gmail/accounts";
import { exchangeCode, GMAIL_SCOPE } from "@/lib/integrations/gmail";
import { tokensMatch } from "@/lib/sheet/link";

const STATE_COOKIE = "gmail_oauth_state";

function back(req: Request, result: string) {
  return NextResponse.redirect(new URL(`/settings?gmail=${result}#gmail`, req.url));
}

/** Google sends her back here after "Connect Gmail". */
export async function GET(req: Request) {
  let user: { email: string };
  try {
    user = await requireUser();
  } catch {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  const url = new URL(req.url);
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value ?? null;
  jar.delete({ name: STATE_COOKIE, path: "/api/gmail" });

  // The one-time state must match, or this isn't the request she started.
  if (!tokensMatch(url.searchParams.get("state"), expected)) return back(req, "expired");
  if (url.searchParams.get("error")) return back(req, "denied");
  const code = url.searchParams.get("code");
  if (!code) return back(req, "denied");

  try {
    const { refreshToken, email, scopes } = await exchangeCode({ code, redirectUri: `${url.origin}/api/gmail/callback`, ...googleClient() });
    if (!scopes.includes(GMAIL_SCOPE)) return back(req, "noscope");
    await saveConnection(getDb(), { ownerEmail: user.email, email, refreshToken });
    return back(req, "connected");
  } catch {
    return back(req, "failed");
  }
}
