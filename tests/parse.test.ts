import { describe, expect, it } from "vitest";
import { parseWorkbook } from "@/lib/excel/parse";
import { makeWorkbook, SEED } from "./helpers/workbook";

describe("parseWorkbook", async () => {
  const parsed = await parseWorkbook(await makeWorkbook(SEED), "seed.xlsx");

  it("finds the header row under a title row and reads people from both sheets", () => {
    expect(parsed.people.map((p) => [p.name, p.arena])).toEqual([
      ["Alex Partner", "tech_law"],
      ["Bo Associate", "tech_law"],
      ["Cy Counsel", "tech_law"],
      ["Dee Founder", "legal_tech"],
    ]);
  });

  it("reads aliases, domains and warm leads", () => {
    const alex = parsed.people[0];
    expect(alex).toMatchObject({
      orgName: "Example Law LLP",
      domain: "examplelaw.in",
      warmType: "worked_with",
      hook: "Leads the telecom desk",
      linkedinUrl: "https://linkedin.com/in/alex",
    });
    expect(parsed.people[3].focus).toBe("AI contract review");
  });

  it("stores emails as 'Not checked' with an import source (rule 1)", () => {
    expect(parsed.people[0].emails).toEqual([
      { address: "alex@examplelaw.in", status: "unknown", sourceUrl: "Imported from seed.xlsx (TMT Firms row 3)" },
    ]);
  });

  it("reports bad emails and unknown warm values instead of guessing", () => {
    const cy = parsed.people[2];
    expect(cy.emails).toEqual([]);
    expect(cy.warmType).toBeNull();
    expect(cy.warmNote).toBe("yes");
    const messages = parsed.issues.map((i) => i.message).join("\n");
    expect(messages).toMatch(/"not an email" doesn't look like an email/);
    expect(messages).toMatch(/warm-lead value "yes" not recognised/);
  });

  it("parses opportunities with honest deadlines and skips unknown types", () => {
    expect(parsed.opportunities.map((o) => [o.title, o.deadline, o.deadlineText])).toEqual([
      ["Summer internship", "2027-01-31", null],
      ["Tech law fellowship", null, "Rolling"],
    ]);
    expect(parsed.issues.some((i) => i.message.includes('Skipped "Mystery thing"'))).toBe(true);
  });
});
