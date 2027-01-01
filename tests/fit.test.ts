import { describe, expect, it } from "vitest";
import { finaliseFit, fitBand, type FitAnswer } from "@/lib/opportunities/fit";
import { parseInventoryIds } from "@/lib/profile/inventory";

const ids = new Set(["EX-TRI-8", "AC-01", "EX-NDA-4"]);
const answer = (over: Partial<FitAnswer> = {}): FitAnswer => ({
  score: 4.5,
  reason: "Telecom regulatory work matches.",
  biggestGap: "No satellite experience.",
  eligible: "yes",
  eligibility: "",
  inventoryRefs: ["EX-TRI-8"],
  ...over,
});

describe("fit score limits", () => {
  it("keeps a well-founded score and rounds to half steps", () => {
    expect(finaliseFit(answer({ score: 4.3 }), ids)).toEqual({
      score: 4.5,
      reason: "Telecom regulatory work matches.",
      gap: "No satellite experience.",
      refs: ["EX-TRI-8"],
    });
  });

  it("clamps out-of-range scores", () => {
    expect(finaliseFit(answer({ score: 9 }), ids).score).toBe(5);
    expect(finaliseFit(answer({ score: -2 }), ids).score).toBe(1);
    expect(finaliseFit(answer({ score: Number.NaN }), ids).score).toBe(1);
  });

  it("drops inventory IDs that don't exist", () => {
    expect(finaliseFit(answer({ inventoryRefs: ["ex-tri-8", "EX-FAKE-9", "AC-01", "AC-01"] }), ids).refs).toEqual(["EX-TRI-8", "AC-01"]);
  });

  it("caps at 3 when nothing in her inventory backs the score", () => {
    expect(finaliseFit(answer({ score: 5, inventoryRefs: ["EX-FAKE-9"] }), ids).score).toBe(3);
  });

  it("caps at 1.5 when she isn't eligible, and puts the reason first in the gap", () => {
    const fit = finaliseFit(answer({ score: 5, eligible: "no", eligibility: "Open to 2nd and 3rd year students only." }), ids);
    expect(fit.score).toBe(1.5);
    expect(fit.gap).toBe("Open to 2nd and 3rd year students only. No satellite experience.");
  });

  it("caps at 4 when eligibility is unclear", () => {
    expect(finaliseFit(answer({ score: 5, eligible: "unclear", eligibility: "Check if final-year students can apply." }), ids).score).toBe(4);
  });

  it("maps scores to plain advice", () => {
    expect(fitBand(5).label).toBe("Apply now");
    expect(fitBand(4.5).label).toBe("Apply now");
    expect(fitBand(4).label).toBe("Apply this week");
    expect(fitBand(3.5).label).toBe("Only with a good reason");
    expect(fitBand(2.5).label).toBe("Skip");
  });

  it("reads inventory IDs", () => {
    expect([...parseInventoryIds("- **EX-TRI-8** Telecom\n- **AC-01** Hackathon\n- **EX-ISAIL-1** AI\n- not **an id**")]).toEqual([
      "EX-TRI-8",
      "AC-01",
      "EX-ISAIL-1",
    ]);
  });
});
