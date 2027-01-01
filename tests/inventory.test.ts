import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildInventory, matchWarm } from "@/lib/profile/inventory";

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
