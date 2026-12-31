/**
 * Email finding without inventing addresses (CLAUDE.md rule 1):
 *  1. "found": the address appears literally on a fetched public page; that
 *     page is the source.
 *  2. "pattern": built from the firm's pattern, which is learned only from 2+
 *     confirmed addresses at the same domain, and only if the domain accepts
 *     mail (MX). The source lists the confirmed examples. Drafts only.
 *  3. Hunter (optional, free tier) for partners and warm leads.
 */
import { promises as dns } from "node:dns";
import { normName } from "@/lib/roster/normalize";
import type { Fetcher } from "./extract";

export const PATTERNS = [
  "first.last",
  "firstlast",
  "first",
  "flast",
  "f.last",
  "first_last",
  "firstl",
  "last",
  "last.first",
] as const;
export type EmailPattern = (typeof PATTERNS)[number];

/** First and last name tokens, ignoring honorifics and middle names. */
export function nameParts(name: string): { first: string; last: string } | null {
  const tokens = normName(name).split(" ").filter((t) => /^[a-z]+$/.test(t));
  if (tokens.length === 0) return null;
  return { first: tokens[0], last: tokens[tokens.length - 1] };
}

export function applyPattern(pattern: EmailPattern, name: string): string | null {
  const p = nameParts(name);
  if (!p) return null;
  const { first, last } = p;
  const single = first === last;
  switch (pattern) {
    case "first.last":
      return single ? null : `${first}.${last}`;
    case "firstlast":
      return single ? null : `${first}${last}`;
    case "first":
      return first;
    case "flast":
      return single ? null : `${first[0]}${last}`;
    case "f.last":
      return single ? null : `${first[0]}.${last}`;
    case "first_last":
      return single ? null : `${first}_${last}`;
    case "firstl":
      return single ? null : `${first}${last[0]}`;
    case "last":
      return single ? null : last;
    case "last.first":
      return single ? null : `${last}.${first}`;
  }
}

export type KnownEmail = { name: string; email: string; sourceUrl: string };

export type InferredPattern = {
  pattern: EmailPattern;
  confidence: number; // share of examples that fit
  examples: KnownEmail[];
};

/**
 * Learn a firm's pattern from confirmed person addresses at one domain.
 * Needs at least 2 matching examples and no competing pattern with as many.
 */
export function inferPattern(domain: string, known: KnownEmail[]): InferredPattern | null {
  const atDomain = known.filter((k) => k.email.toLowerCase().endsWith(`@${domain}`));
  if (atDomain.length < 2) return null;
  const counts = new Map<EmailPattern, KnownEmail[]>();
  for (const k of atDomain) {
    const local = k.email.toLowerCase().split("@")[0];
    for (const p of PATTERNS) {
      if (applyPattern(p, k.name) === local) counts.set(p, [...(counts.get(p) ?? []), k]);
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1].length - a[1].length);
  if (ranked.length === 0) return null;
  const [best, examples] = ranked[0];
  if (examples.length < 2) return null;
  if (ranked[1] && ranked[1][1].length === examples.length) return null; // ambiguous
  return { pattern: best, confidence: examples.length / atDomain.length, examples };
}

/** Generic inboxes are a firm's, not a person's. */
export function isRoleAddress(email: string): boolean {
  return /^(info|contact|hello|admin|careers|jobs|hr|recruit\w*|mail|office|enquir\w*|inquir\w*|support|legal|team|internship\w*|media|press|marketing|delhi|mumbai|bangalore|bengaluru|chennai|kolkata|hyderabad|pune|noida|gurgaon|gurugram)@/i.test(
    email,
  );
}

/** Does this person's name plausibly match the address's local part? */
export function emailMatchesName(email: string, name: string): boolean {
  const local = email.toLowerCase().split("@")[0].replace(/[^a-z]/g, "");
  const p = nameParts(name);
  if (!p || local.length < 2) return false;
  return local.includes(p.last) || (local.includes(p.first) && p.first.length >= 3);
}

export type MxChecker = (domain: string) => Promise<boolean>;

export const hasMx: MxChecker = async (domain) => {
  try {
    const records = await Promise.race([
      dns.resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
    ]);
    return records.length > 0;
  } catch {
    return false;
  }
};

export type HunterResult = {
  email: string;
  status: "verified" | "found" | "pattern";
  sourceUrl: string;
  raw: unknown;
};

/** Hunter Email Finder (free tier). Null when nothing usable comes back. */
export async function hunterFind(
  apiKey: string,
  name: string,
  domain: string,
  fetcher: Fetcher = fetch,
): Promise<HunterResult | null> {
  const p = nameParts(name);
  if (!p) return null;
  const u = new URL("https://api.hunter.io/v2/email-finder");
  u.searchParams.set("domain", domain);
  u.searchParams.set("first_name", p.first);
  u.searchParams.set("last_name", p.last);
  u.searchParams.set("api_key", apiKey);
  const res = await fetcher(u.toString(), { signal: AbortSignal.timeout(20_000) });
  if (res.status === 429 || res.status === 402) return null; // free quota used up
  if (!res.ok) throw new Error(`Hunter answered ${res.status}`);
  const { data } = (await res.json()) as {
    data?: { email?: string; verification?: { status?: string }; sources?: { uri?: string }[] };
  };
  if (!data?.email) return null;
  const source = data.sources?.find((s) => s.uri)?.uri;
  const verified = data.verification?.status === "valid";
  return {
    email: data.email.toLowerCase(),
    // Verified by Hunter's check; "found" only with a public source page;
    // anything else is Hunter's own guess, so it stays a pattern.
    status: verified ? "verified" : source ? "found" : "pattern",
    sourceUrl: source ?? `Hunter.io email finder (${domain})`,
    raw: data,
  };
}
