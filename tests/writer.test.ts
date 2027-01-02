import { describe, expect, it } from "vitest";
import { buildInventory } from "@/lib/profile/inventory";
import { assembleEmail, checkDraft, citedItems, OPT_OUT, senderName } from "@/lib/outreach/writer";

const ids = new Set(["EX-EX-1", "AC-01"]);
const para = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

describe("draft checks (rule 3 and the voice rules)", () => {
  it("passes a clean, grounded paragraph", () => {
    expect(checkDraft({ subject: "Telecom licensing internship", paragraph: para(90), inventoryRefs: ["ex-ex-1", "EX-FAKE-1"] }, "first", ids)).toEqual({
      refs: ["EX-EX-1"],
      problems: [],
    });
  });

  it("rejects ungrounded, dashed, cliché, over-long or greeting-led text", () => {
    const r = checkDraft(
      { subject: "x".repeat(80), paragraph: `Dear Asha, I hope this email finds you well — I am passionate. ${para(150)} Regards`, inventoryRefs: [] },
      "first",
      ids,
    );
    expect(r.problems.join(" | ")).toMatch(/no real inventory item/);
    expect(r.problems.join(" | ")).toMatch(/dash/);
    expect(r.problems.join(" | ")).toMatch(/finds you well/);
    expect(r.problems.join(" | ")).toMatch(/passionate/);
    expect(r.problems.join(" | ")).toMatch(/greeting/);
    expect(r.problems.join(" | ")).toMatch(/sign-off/);
    expect(r.problems.join(" | ")).toMatch(/words/);
    expect(r.problems.join(" | ")).toMatch(/subject/);
  });

  it("rejects guilt-trip follow-ups", () => {
    const r = checkDraft({ subject: "x", paragraph: `Just following up since I haven't heard back. ${para(30)}`, inventoryRefs: ["AC-01"] }, "follow_up", ids);
    expect(r.problems.some((p) => /guilt-trip/.test(p))).toBe(true);
  });
});

describe("assembling the email (code, not the model)", () => {
  const recipient = { name: "Asha Rao", role: "Partner", org: "Example Law LLP", arena: "tech_law" as const, focus: null, hook: null, closeness: null };

  it("formal greeting for lawyers, CV line, sign-off, signature and opt-out", () => {
    const body = assembleEmail({ recipient, paragraph: "Body.", kind: "first", signature: "Example Student\nENLU", fallbackName: null, hasCv: true });
    expect(body).toBe(`Dear Asha Rao,\n\nBody.\n\nI have attached my CV for your reference.\n\nKind regards,\nExample Student\nENLU\n\n${OPT_OUT}`);
  });

  it("first-name greeting for founders; no CV line on follow-ups; falls back to her name", () => {
    const body = assembleEmail({
      recipient: { ...recipient, name: "Priya Nair", arena: "legal_tech" },
      paragraph: "Body.",
      kind: "follow_up",
      signature: "",
      fallbackName: "Example Student",
      hasCv: false,
    });
    expect(body.startsWith("Hi Priya,")).toBe(true);
    expect(body).not.toContain("attached my CV");
    expect(body).toContain("Kind regards,\nExample Student");
  });

  it("finds her name and the cited lines in the inventory", () => {
    const inv = buildInventory("# Inventory: Example Student\n\n- **EX-EX-1** Researched X.\n- **AC-01** Won Y.", "file");
    expect(senderName(inv)).toBe("Example Student");
    expect(citedItems(inv.markdown, ["AC-01", "EX-NOPE-1"])).toBe("**AC-01** Won Y.\nEX-NOPE-1 (not found)");
  });
});
