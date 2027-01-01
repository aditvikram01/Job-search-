// Optimistic check only: pages re-check the session and allowlist
// server-side in app/(app)/layout.tsx.
export { auth as proxy } from "@/auth";

export const config = {
  // /api/inngest is called by Inngest and checks its own signature (INNGEST_SIGNING_KEY).
  // /api/sheet checks its own private token (Google Sheets fetches it without a login).
  matcher: ["/((?!api/auth|api/inngest|api/sheet|login|_next/static|_next/image|favicon.ico).*)"],
};
