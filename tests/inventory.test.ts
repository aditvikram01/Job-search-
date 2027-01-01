import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildInventory, matchWarm, parseInventoryIds, parseWorkedWith } from "@/lib/profile/inventory";

const inv = buildInventory(readFileSync("profile.example/inventory.md", "utf8"), "file");

describe("inventory", () => {
  it("reads the worked-with table and alumni signals", () => {
    expect(inv.workedWith).toEqual([{ name: "Alex Partner", firm: "Example Law LLP, Bengaluru", team: "TMT", when: "Jan 2026" }]);
    expect(inv.alumniSignals).toEqual(["Example National Law University", "ENLU"]);
  });

  it("matches worked-with by name and firm", () => {
    expect(matchWarm(inv, { name: "Mr. Alex Partner", orgName: "Example Law LLP" })).toEqual({
      warmType: "worked_with",
      note: "TMT, Jan 2026",
    });
    expect(matchWarm(inv, { name: "Alex Partner", orgName: "Totally Different & Co" })).toBeNull();
  });

  it("flags alumni only as unconfirmed, from public text", () => {
    expect(matchWarm(inv, { name: "Someone" }, "B.A. LL.B., ENLU, 2015")?.warmType).toBe("alumni_unverified");
    expect(matchWarm(inv, { name: "Someone" }, "NLSIU 2015")).toBeNull();
  });
});

describe("inventory pasted from a rendered preview", () => {
  // What copying the formatted table and list from a markdown preview gives:
  // no "|", no "##", no "**", cells separated by tabs.
  const rendered = [
    "Inventory: Example",
    "People she has worked with (warm leads)",
    "Person\tFirm\tTeam\tWhen",
    "Alex Partner\tExample Law LLP, Bengaluru\tTMT\tApr 2026",
    "Sam Counsel\tSample & Co, Mumbai\tTMT\tJan 2026",
    'Alumni signal for warm-matching: "ENLU".',
    "Experience proof points",
    "EX-EX-1 Researched intermediary liability for AI platforms.",
    "EX-EX-2 Telecom licensing research.",
    "AC-01 Winner, a moot court competition.",
    "The team (see EX-EX-1 above) also asked about AC-99.",
  ].join("\n");

  it("still finds the worked-with table", () => {
    const inv = buildInventory(rendered, "database");
    expect(inv.workedWith.map((w) => [w.name, w.team])).toEqual([
      ["Alex Partner", "TMT"],
      ["Sam Counsel", "TMT"],
    ]);
    expect(inv.alumniSignals).toEqual(["ENLU"]);
  });

  it("still finds item IDs without bold, but not IDs mentioned in prose", () => {
    expect([...parseInventoryIds(rendered)]).toEqual(["EX-EX-1", "EX-EX-2", "AC-01"]);
  });

  it("reads the real markdown format the same as before", () => {
    const md = readFileSync("profile.example/inventory.md", "utf8");
    expect(parseWorkedWith(md)).toHaveLength(1);
    expect([...parseInventoryIds(md)]).toEqual(["ID-01", "EX-EX-1"]);
  });
});
