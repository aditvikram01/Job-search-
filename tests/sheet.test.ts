import { describe, expect, it } from "vitest";
import { tokensMatch } from "@/lib/sheet/link";
import { appBaseUrl, csvCell, sheetRow, toCsv } from "@/lib/sheet/rows";
import type { RosterPerson } from "@/lib/roster/queries";

const person = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Asha Rao",
  role: "Partner, TMT",
  focus: "telecom licensing",
  hook: "Advised on GMPCS authorisation",
  stage: "new",
  org: { name: "Example Law LLP" },
  bestEmail: { address: "asha.rao@examplelaw.in", status: "found" },
} as unknown as RosterPerson;

describe("the 7-column sheet", () => {
  it("builds exactly the agreed columns", () => {
    expect(sheetRow(person, "https://desk.example")).toEqual({
      Name: "Asha Rao",
      Position: "Partner, TMT",
      Email: "asha.rao@examplelaw.in (Found on a public page)",
      Company: "Example Law LLP",
      "Team and work": "telecom licensing. Advised on GMPCS authorisation",
      Status: "Not contacted",
      Action: "https://desk.example/draft/11111111-1111-1111-1111-111111111111?kind=first",
    });
  });

  it("escapes formula-looking cells and quotes commas and newlines", () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell("+91 98")).toBe("'+91 98");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("Rao, Asha")).toBe('"Rao, Asha"');
    expect(csvCell("plain")).toBe("plain");
    expect(toCsv([sheetRow(person, null)]).split("\r\n")[0]).toBe("Name,Position,Email,Company,Team and work,Status,Action");
  });

  it("finds the app's URL from env", () => {
    expect(appBaseUrl({ APP_URL: "https://x.app/" } as unknown as NodeJS.ProcessEnv)).toBe("https://x.app");
    expect(appBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: "desk.vercel.app" } as unknown as NodeJS.ProcessEnv)).toBe("https://desk.vercel.app");
    expect(appBaseUrl({} as unknown as NodeJS.ProcessEnv)).toBeNull();
  });

  it("compares tokens safely", () => {
    expect(tokensMatch("abc", "abc")).toBe(true);
    expect(tokensMatch("abd", "abc")).toBe(false);
    expect(tokensMatch("ab", "abc")).toBe(false);
    expect(tokensMatch(null, "abc")).toBe(false);
    expect(tokensMatch("abc", null)).toBe(false);
  });
});
