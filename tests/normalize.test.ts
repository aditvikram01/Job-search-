import { describe, expect, it } from "vitest";
import {
  domainFrom,
  normName,
  normOrg,
  opportunityKey,
  parseDeadline,
  parseEmails,
  parseEmailStatus,
  parseOpportunityType,
  parseStage,
  parseWarm,
  personKeys,
  safeHref,
  seniorityFromRole,
} from "@/lib/roster/normalize";

describe("names and keys", () => {
  it("normalises names: case, accents, punctuation, honorifics", () => {
    expect(normName("  Mr. Nikhil  Narendran ")).toBe("nikhil narendran");
    expect(normName("Justice Aman Chaudhary")).toBe("aman chaudhary");
    expect(normName("Zoë O'Brien")).toBe("zoe o brien");
  });

  it("normalises firm names so & and suffixes don't split a firm", () => {
    expect(normOrg("Saikrishna & Associates")).toBe(normOrg("Saikrishna and Associates"));
    expect(normOrg("Shardul Amarchand Mangaldas & Co")).toBe("shardul amarchand mangaldas");
    expect(normOrg("Khaitan & Co.")).toBe("khaitan");
    expect(normOrg("Ikigai Law LLP")).toBe("ikigai law");
  });

  it("extracts a domain or returns null", () => {
    expect(domainFrom("https://www.Trilegal.com/team")).toBe("trilegal.com");
    expect(domainFrom("nishithdesai.com")).toBe("nishithdesai.com");
    expect(domainFrom("Trilegal")).toBeNull();
    expect(domainFrom("")).toBeNull();
  });

  it("gives a domain key first and a firm-name key as fallback", () => {
    expect(personKeys("Nikhil Narendran", { domain: "trilegal.com", name: "Trilegal" })).toEqual([
      "nikhil narendran|trilegal.com",
      "nikhil narendran|trilegal",
    ]);
    expect(personKeys("A B", {})).toEqual(["a b|"]);
  });

  it("keys opportunities by URL, else title + organisation", () => {
    expect(opportunityKey({ url: "https://www.x.com/apply/", title: "A" })).toBe("url:x.com/apply");
    expect(opportunityKey({ title: "Summer Internship", orgName: "JSA" })).toBe("title:summer internship|jsa");
  });
});

describe("cell parsing", () => {
  it("finds emails in messy cells and rejects non-emails", () => {
    expect(parseEmails("mailto:A@Firm.com; b@firm.co.in")).toEqual(["a@firm.com", "b@firm.co.in"]);
    expect(parseEmails("ask at reception")).toEqual([]);
  });

  it("maps labels and raw values", () => {
    expect(parseStage("Waiting for reply")).toBe("following_up");
    expect(parseStage("following_up")).toBe("following_up");
    expect(parseStage("whatever")).toBeNull();
    expect(parseEmailStatus("Guessed from firm pattern")).toBe("pattern");
    expect(parseEmailStatus("")).toBeNull();
  });

  it("never guesses a relationship", () => {
    expect(parseWarm("Worked with (Trilegal TMT)")).toBe("worked_with");
    expect(parseWarm("RGNUL alum?")).toBe("alumni_unverified");
    expect(parseWarm("Alumni")).toBe("alumni");
    expect(parseWarm("no")).toBe("none");
    expect(parseWarm("yes")).toBeNull();
  });

  it("guesses seniority only from clear titles", () => {
    expect(seniorityFromRole("Managing Partner")).toBe("partner");
    expect(seniorityFromRole("Co-founder & CEO")).toBe("founder");
    expect(seniorityFromRole("Senior Associate")).toBe("associate");
    expect(seniorityFromRole("Of Counsel")).toBe("counsel");
    expect(seniorityFromRole("Head of Legal")).toBe("other");
  });

  it("recognises opportunity types", () => {
    expect(parseOpportunityType("Vacation Scheme")).toBe("vacation_scheme");
    expect(parseOpportunityType("Summer internship 2027")).toBe("internship");
    expect(parseOpportunityType("Misc")).toBeNull();
  });
});

describe("deadlines: a real date or nothing", () => {
  it.each([
    ["2027-01-15", "2027-01-15"],
    ["15/01/2027", "2027-01-15"],
    ["15 Jan 2027", "2027-01-15"],
    ["15th January, 2027", "2027-01-15"],
    ["January 15, 2027", "2027-01-15"],
    ["Sept 3 2027", "2027-09-03"],
  ])("%s → %s", (input, out) => {
    expect(parseDeadline(input)).toBe(out);
  });

  it.each(["Rolling", "15 March", "31/02/2027", "ASAP", ""])("%s → null", (input) => {
    expect(parseDeadline(input)).toBeNull();
  });

  it("accepts Excel dates", () => {
    expect(parseDeadline(new Date("2027-03-01T00:00:00Z"))).toBe("2027-03-01");
  });
});

describe("safeHref", () => {
  it("allows only http(s) links", () => {
    expect(safeHref("https://linkedin.com/in/x")).toBe("https://linkedin.com/in/x");
    expect(safeHref("linkedin.com/in/x")).toBe("https://linkedin.com/in/x");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,hi")).toBeNull();
    expect(safeHref("Profile")).toBeNull();
  });
});
