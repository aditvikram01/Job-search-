import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyPattern,
  emailMatchesName,
  inferPattern,
  isRoleAddress,
  nameParts,
} from "@/lib/integrations/email-finder";
import {
  BlockedUrlError,
  decodeCfEmail,
  fetchPage,
  htmlToPage,
  isBlockedHost,
  robotsAllows,
} from "@/lib/integrations/extract";
import { brave, exa, tavily } from "@/lib/integrations/search";

const html = readFileSync("tests/fixtures/firm-team.html", "utf8");

describe("page extraction", () => {
  const page = htmlToPage("https://www.examplelaw.in/practices/tmt", html);

  it("keeps visible text and drops scripts", () => {
    expect(page.title).toBe("Technology, Media & Telecom | Example Law LLP");
    expect(page.text).toContain("Asha leads our telecom regulatory practice");
    expect(page.text).not.toContain("fake.person");
    expect(page.markdown).toContain("Asha Rao");
  });

  it("finds mailto, plain-text and Cloudflare-protected emails, but not image names", () => {
    expect(page.emails.sort()).toEqual(["asha.rao@examplelaw.in", "info@examplelaw.in", "vikram.shah@examplelaw.in"]);
  });

  it("makes links absolute", () => {
    expect(page.links).toContainEqual({ href: "https://www.examplelaw.in/people/asha-rao", text: "Asha Rao" });
  });

  it("decodes Cloudflare email protection", () => {
    expect(decodeCfEmail("6a1c0301180b074419020b022a0f120b071a060f060b1d440304")).toBe("vikram.shah@examplelaw.in");
    expect(decodeCfEmail("zz")).toBeNull();
  });
});

describe("rule 2: LinkedIn is never fetched", () => {
  it("blocks every LinkedIn host", () => {
    expect(isBlockedHost("https://www.linkedin.com/in/someone")).toBe(true);
    expect(isBlockedHost("https://in.linkedin.com/in/someone")).toBe(true);
    expect(isBlockedHost("https://lnkd.in/abc")).toBe(true);
    expect(isBlockedHost("https://linkedin.com.evil.example/x")).toBe(false);
    expect(isBlockedHost("https://examplelaw.in")).toBe(false);
  });

  it("refuses before making any request", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response("");
    };
    await expect(fetchPage("https://www.linkedin.com/in/x", fetcher)).rejects.toBeInstanceOf(BlockedUrlError);
    expect(calls).toBe(0);
  });

  it("refuses a redirect that lands on LinkedIn", async () => {
    const fetcher = async (url: string | URL | Request) => {
      if (String(url).endsWith("/robots.txt")) return new Response("");
      const res = new Response("<html></html>", { headers: { "content-type": "text/html" } });
      Object.defineProperty(res, "url", { value: "https://www.linkedin.com/in/x" });
      return res;
    };
    await expect(fetchPage("https://short.example/x", fetcher)).rejects.toBeInstanceOf(BlockedUrlError);
  });
});

describe("robots.txt", () => {
  const robots = `
User-agent: *
Disallow: /private
Allow: /private/public

User-agent: BadBot
Disallow: /
`;
  it("applies the * group, longest rule wins", () => {
    expect(robotsAllows(robots, "/people")).toBe(true);
    expect(robotsAllows(robots, "/private/x")).toBe(false);
    expect(robotsAllows(robots, "/private/public/team")).toBe(true);
  });

  it("prefers a group naming us", () => {
    expect(robotsAllows("User-agent: *\nDisallow:\n\nUser-agent: OutreachDeskBot\nDisallow: /", "/x")).toBe(false);
  });

  it("allows everything when robots.txt is empty", () => {
    expect(robotsAllows("", "/anything")).toBe(true);
  });

  it("fetchPage respects it", async () => {
    const fetcher = async (url: string | URL | Request) =>
      String(url).endsWith("/robots.txt") ? new Response("User-agent: *\nDisallow: /team") : new Response("<p>x</p>");
    await expect(fetchPage("https://blocked.example/team", fetcher)).rejects.toThrow(/asks bots not to read/);
  });
});

describe("email patterns: never invented", () => {
  it("splits names, ignoring honorifics and middle names", () => {
    expect(nameParts("Mr. Probir Roy Chowdhury")).toEqual({ first: "probir", last: "chowdhury" });
  });

  it("applies patterns", () => {
    expect(applyPattern("first.last", "Asha Rao")).toBe("asha.rao");
    expect(applyPattern("flast", "Asha Rao")).toBe("arao");
    expect(applyPattern("first.last", "Madonna")).toBeNull();
  });

  const known = [
    { name: "Asha Rao", email: "asha.rao@examplelaw.in", sourceUrl: "u1" },
    { name: "Vikram Shah", email: "vikram.shah@examplelaw.in", sourceUrl: "u2" },
    { name: "Other Domain", email: "other.domain@elsewhere.in", sourceUrl: "u3" },
  ];

  it("learns a pattern from 2+ confirmed addresses at the domain", () => {
    const p = inferPattern("examplelaw.in", known)!;
    expect(p.pattern).toBe("first.last");
    expect(p.confidence).toBe(1);
    expect(p.examples.map((e) => e.sourceUrl)).toEqual(["u1", "u2"]);
  });

  it("refuses with only one example", () => {
    expect(inferPattern("examplelaw.in", known.slice(0, 1))).toBeNull();
  });

  it("refuses when two patterns tie", () => {
    expect(
      inferPattern("x.in", [
        { name: "Asha Rao", email: "asha.rao@x.in", sourceUrl: "a" },
        { name: "Vik Shah", email: "vshah@x.in", sourceUrl: "b" },
      ]),
    ).toBeNull();
  });

  it("spots role inboxes and checks names against addresses", () => {
    expect(isRoleAddress("info@examplelaw.in")).toBe(true);
    expect(isRoleAddress("asha.rao@examplelaw.in")).toBe(false);
    expect(emailMatchesName("asha.rao@examplelaw.in", "Asha Rao")).toBe(true);
    expect(emailMatchesName("vikram.shah@examplelaw.in", "Asha Rao")).toBe(false);
  });
});

describe("search providers", () => {
  const reply = (body: unknown) => async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

  it("normalises Tavily, Brave and Exa results", async () => {
    expect(await tavily("k", reply({ results: [{ title: "T", url: "https://a", content: "S" }] })).search("q")).toEqual([
      { title: "T", url: "https://a", snippet: "S" },
    ]);
    expect(
      await brave("k", reply({ web: { results: [{ title: "T", url: "https://a", description: "<strong>S</strong>" }] } })).search("q"),
    ).toEqual([{ title: "T", url: "https://a", snippet: "S" }]);
    expect(await exa("k", reply({ results: [{ title: "T", url: "https://a", text: "S" }] })).search("q")).toEqual([
      { title: "T", url: "https://a", snippet: "S" },
    ]);
  });

  it("explains quota and key errors", async () => {
    const fail = (status: number) => async () => new Response("", { status });
    await expect(tavily("k", fail(429)).search("q")).rejects.toThrow(/free quota/);
    await expect(brave("k", fail(401)).search("q")).rejects.toThrow(/SEARCH_API_KEY/);
  });
});

describe("block boundaries", () => {
  it("keeps words in adjacent blocks apart", () => {
    const p = htmlToPage("https://x.in", "<main><h3>Kiran Mehta</h3><p>Partner</p><li>One</li><li>Two</li></main>");
    expect(p.text).toBe("Kiran Mehta Partner One Two");
  });
});

describe("error messages", async () => {
  const { errorMessage } = await import("@/lib/pipelines/common");
  it("explains Node's bare 'fetch failed'", () => {
    const e = new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    expect(errorMessage(e)).toBe("couldn't connect: the address doesn't exist or isn't reachable");
    expect(errorMessage(new Error("HTTP 404"))).toBe("HTTP 404");
  });
});
