/**
 * Fetch a public page and turn it into markdown, plain text, links and the
 * email addresses that literally appear on it (CLAUDE.md section 4).
 *
 * - linkedin.com is refused outright (rule 2).
 * - robots.txt is respected, and the request says who is asking.
 * - Cloudflare's "email protection" obfuscation is decoded, since many firm
 *   sites use it; anything else hidden by scripts is simply not found.
 */
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

export const USER_AGENT =
  "OutreachDeskBot/1.0 (private job-search assistant; low volume; respects robots.txt)";

export type Page = {
  url: string;
  title: string | null;
  markdown: string;
  text: string; // whitespace-collapsed visible text, for verifying LLM output
  links: { href: string; text: string }[];
  emails: string[];
};

export class BlockedUrlError extends Error {}

const MAX_BYTES = 2_000_000;
const MAX_MARKDOWN = 60_000;
const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/** Rule 2: never fetch LinkedIn, whatever the subdomain or path. */
export function isBlockedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "linkedin.com" || host.endsWith(".linkedin.com") || host === "lnkd.in";
  } catch {
    return true;
  }
}

/** Cloudflare email protection: hex string, first byte is the XOR key. */
export function decodeCfEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(out) ? out.toLowerCase() : null;
}

/**
 * robots.txt check: our own group if one names us, otherwise "*". The
 * longest matching Allow/Disallow rule wins; ties go to Allow.
 */
export function robotsAllows(robotsTxt: string, path: string): boolean {
  type Group = { agents: string[]; allow: string[]; disallow: string[] };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current || !value) continue;
    if (field === "allow") current.allow.push(value);
    if (field === "disallow") current.disallow.push(value);
  }
  const ours = groups.filter((g) => g.agents.some((a) => a !== "*" && "outreachdeskbot".includes(a)));
  const chosen = ours.length ? ours : groups.filter((g) => g.agents.includes("*"));
  const longest = (rules: string[]) =>
    Math.max(
      -1,
      ...rules
        .map((r) => r.replace(/\*$/, "").replace(/\$$/, ""))
        .filter((r) => path.startsWith(r))
        .map((r) => r.length),
    );
  const allow = longest(chosen.flatMap((g) => g.allow));
  const disallow = longest(chosen.flatMap((g) => g.disallow));
  return allow >= disallow;
}

const BLOCKS =
  "p, div, li, ul, ol, h1, h2, h3, h4, h5, h6, td, th, tr, br, hr, section, article, header, footer, aside, nav, dt, dd, blockquote, figcaption, address";

const turndown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" });

export function htmlToPage(url: string, html: string): Page {
  const { document } = parseHTML(html);

  // Decode Cloudflare-protected emails before anything is stripped.
  for (const el of document.querySelectorAll("[data-cfemail]")) {
    const email = decodeCfEmail(el.getAttribute("data-cfemail") ?? "");
    if (email) el.replaceWith(document.createTextNode(email));
  }
  for (const a of document.querySelectorAll('a[href*="/cdn-cgi/l/email-protection#"]')) {
    const hex = (a.getAttribute("href") ?? "").split("#")[1] ?? "";
    const email = decodeCfEmail(hex);
    if (email) a.setAttribute("href", `mailto:${email}`);
  }

  const title = document.querySelector("title")?.textContent?.trim() || null;

  const links: Page["links"] = [];
  const mailtos = new Set<string>();
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href") ?? "";
    if (/^mailto:/i.test(href)) {
      const addr = decodeURIComponent(href.replace(/^mailto:/i, "").split("?")[0]).trim().toLowerCase();
      if (addr.includes("@")) mailtos.add(addr);
      continue;
    }
    try {
      const abs = new URL(href, url);
      if (abs.protocol === "http:" || abs.protocol === "https:") {
        abs.hash = "";
        links.push({ href: abs.toString(), text: (a.textContent ?? "").replace(/\s+/g, " ").trim() });
      }
    } catch {
      // ignore malformed links
    }
  }

  for (const el of document.querySelectorAll("script, style, noscript, svg, iframe, form")) el.remove();
  // Keep block boundaries as spaces, so "<h3>Asha Rao</h3><p>Partner" reads "Asha Rao Partner".
  for (const el of document.querySelectorAll(BLOCKS)) {
    el.before(document.createTextNode(" "));
    el.after(document.createTextNode(" "));
  }
  const body = document.querySelector("main") ?? document.body ?? document.documentElement;
  const text = (body?.textContent ?? "").replace(/\s+/g, " ").trim();
  let markdown = "";
  try {
    markdown = turndown.turndown(body?.innerHTML ?? "");
  } catch {
    markdown = text;
  }
  markdown = markdown.replace(/\n{3,}/g, "\n\n").slice(0, MAX_MARKDOWN);

  const emails = new Set(mailtos);
  for (const m of text.matchAll(EMAIL_IN_TEXT)) emails.add(m[0].toLowerCase().replace(/\.$/, ""));
  // Image file names like logo@2x.png are not email addresses.
  const realEmails = [...emails].filter((e) => !/\.(png|jpe?g|gif|svg|webp)$/i.test(e));

  return { url, title, markdown, text, links, emails: realEmails };
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const robotsCache = new Map<string, Promise<string>>();

async function robotsFor(origin: string, fetcher: Fetcher): Promise<string> {
  let p = robotsCache.get(origin);
  if (!p) {
    p = fetcher(`${origin}/robots.txt`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    robotsCache.set(origin, p);
  }
  return p;
}

/** Fetch one public page. Throws BlockedUrlError for LinkedIn or robots.txt. */
export async function fetchPage(url: string, fetcher: Fetcher = fetch): Promise<Page> {
  if (isBlockedHost(url)) throw new BlockedUrlError(`Refusing to fetch ${url}: LinkedIn is never fetched.`);
  const u = new URL(url);
  const robots = await robotsFor(u.origin, fetcher);
  if (robots && !robotsAllows(robots, u.pathname)) {
    throw new BlockedUrlError(`${u.hostname} asks bots not to read ${u.pathname}.`);
  }

  const res = await fetcher(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${u.hostname} answered ${res.status} for ${u.pathname}`);
  const type = res.headers.get("content-type") ?? "";
  if (!/html|xml/.test(type)) throw new Error(`${url} is not a web page (${type || "unknown type"})`);
  const finalUrl = res.url || url;
  if (isBlockedHost(finalUrl)) throw new BlockedUrlError(`${url} redirected to LinkedIn; not followed.`);
  const buf = await res.arrayBuffer();
  const html = new TextDecoder().decode(buf.byteLength > MAX_BYTES ? buf.slice(0, MAX_BYTES) : buf);
  return htmlToPage(finalUrl, html);
}

/** Optional fallback for script-rendered pages (CLAUDE.md section 4). */
export async function fetchViaJina(url: string, apiKey: string, fetcher: Fetcher = fetch): Promise<Page> {
  if (isBlockedHost(url)) throw new BlockedUrlError(`Refusing to fetch ${url}: LinkedIn is never fetched.`);
  const res = await fetcher(`https://r.jina.ai/${url}`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "text/plain" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Reader answered ${res.status} for ${url}`);
  const markdown = (await res.text()).slice(0, MAX_MARKDOWN);
  const text = markdown.replace(/[#*_>`[\]()!-]+/g, " ").replace(/\s+/g, " ").trim();
  const emails = [...new Set([...text.matchAll(EMAIL_IN_TEXT)].map((m) => m[0].toLowerCase()))];
  const links = [...markdown.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => ({ href: m[2], text: m[1] }));
  return { url, title: null, markdown, text, links, emails };
}
