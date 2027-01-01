import { describe, expect, it } from "vitest";
import { finaliseMatch, matchBand } from "@/lib/people/match";

const ids = new Set(["EX-TRI-1", "EX-TRI-8", "EX-NDA-5"]);

describe("closeness score limits", () => {
  it("keeps a project-backed score, rounded to half steps, with known IDs only", () => {
    expect(finaliseMatch({ score: 4.7, reason: "Telecom licensing.", inventoryRefs: ["ex-tri-1", "EX-FAKE-2", "EX-TRI-8"] }, ids)).toEqual({
      score: 4.5,
      reason: "Telecom licensing.",
      refs: ["EX-TRI-1", "EX-TRI-8"],
    });
  });

  it("caps at 2.5 without a real project behind it", () => {
    expect(finaliseMatch({ score: 5, reason: "TMT partner.", inventoryRefs: [] }, ids).score).toBe(2.5);
    expect(finaliseMatch({ score: 4, reason: "x", inventoryRefs: ["EX-NOPE-1"] }, ids).score).toBe(2.5);
  });

  it("clamps nonsense", () => {
    expect(finaliseMatch({ score: 11, reason: "", inventoryRefs: ["EX-NDA-5"] }, ids).score).toBe(5);
    expect(finaliseMatch({ score: Number.NaN, reason: "", inventoryRefs: ["EX-NDA-5"] }, ids).score).toBe(1);
  });

  it("describes closeness in plain words", () => {
    expect(matchBand(5).label).toBe("Very close to her work");
    expect(matchBand(4).label).toBe("Close to her work");
    expect(matchBand(3).label).toBe("Some overlap");
    expect(matchBand(1.5).label).toBe("Far from her work");
  });
});
