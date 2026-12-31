import { auth } from "@/auth";
import { isAllowed } from "./allowlist";

/**
 * For server actions and route handlers: the proxy only redirects pages,
 * so every mutation and download checks the session and allowlist itself.
 */
export async function requireUser(): Promise<{ email: string }> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAllowed(email)) throw new Error("Not signed in");
  return { email };
}
