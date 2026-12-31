import { describe, expect, it } from "vitest";
import { mergeOpportunity, mergePerson, type PersonState } from "@/lib/excel/merge";
import type { OpportunityRow, PersonRow } from "@/lib/excel/parse";

const NOW = new Date("2026-12-31T10:00:00Z");

function person(over: Partial<PersonState> = {}): PersonState {
  return {
    role: "Partner",
    city: null,
    seniority: "partner",
    linkedinUrl: null,
    warmType: "none",
    warmNote: null,
    hook: null,
    focus: null,
    stage: "new",
    notes: null,
    sourceUrls: [],
    humanEditedFields: [],
    conflicts: [],
    ...over,
  };
}

function row(over: Partial<PersonRow> = {}): PersonRow {
  return {
    ref: "TMT Firms row 2",
    arena: "tech_law",
    name: "Nikhil Narendran",
    role: null,
    seniority: null,
    orgName: "Trilegal",
    domain: null,
    website: null,
    city: null,
    emails: [],
    linkedinUrl: null,
    warmType: null,
    warmNote: null,
    hook: null,
    focus: null,
    stage: null,
    sourceUrls: [],
    notes: null,
    ...over,
  };
}

describe("mergePerson", () => {
  it("fills empty fields", () => {
    const m = mergePerson(person(), row({ hook: "Leads TMT", focus: "Telecom" }), "seed.xlsx", NOW);
    expect(m.changes).toMatchObject({ hook: "Leads TMT", focus: "Telecom" });
    expect(m.newConflicts).toEqual([]);
  });

  it("ignores differences in case and spacing", () => {
    const m = mergePerson(person({ hook: "Leads TMT" }), row({ hook: "  leads   tmt " }), "s", NOW);
    expect(m.changedFields).toEqual([]);
  });

  it("lets the sheet update a field nobody edited in the app", () => {
    const m = mergePerson(person({ hook: "Old" }), row({ hook: "New" }), "s", NOW);
    expect(m.changes.hook).toBe("New");
  });

  it("never overwrites a human edit; records a conflict instead", () => {
    const m = mergePerson(
      person({ hook: "Her edit", humanEditedFields: ["hook"] }),
      row({ hook: "Sheet value" }),
      "seed.xlsx",
      NOW,
    );
    expect(m.changes.hook).toBeUndefined();
    expect(m.newConflicts).toEqual([
      { field: "hook", kept: "Her edit", incoming: "Sheet value", source: "seed.xlsx", at: NOW.toISOString() },
    ]);
  });

  it("does not record the same conflict twice", () => {
    const existing = person({
      hook: "Her edit",
      humanEditedFields: ["hook"],
      conflicts: [{ field: "hook", kept: "Her edit", incoming: "Sheet value", source: "s", at: "x" }],
    });
    const m = mergePerson(existing, row({ hook: "sheet value" }), "s", NOW);
    expect(m.newConflicts).toEqual([]);
    expect(m.changes.conflicts).toBeUndefined();
  });

  it("does not clear a warm lead from a blank or 'no'", () => {
    const m = mergePerson(person({ warmType: "worked_with" }), row({ warmType: "none" }), "s", NOW);
    expect(m.changes.warmType).toBeUndefined();
  });

  it("only moves stage forward from 'Not contacted'", () => {
    expect(mergePerson(person(), row({ stage: "sent" }), "s", NOW).changes.stage).toBe("sent");
    expect(mergePerson(person({ stage: "replied" }), row({ stage: "new" }), "s", NOW).changes.stage).toBeUndefined();
    expect(mergePerson(person({ stage: "sent" }), row({ stage: "closed" }), "s", NOW).changes.stage).toBeUndefined();
  });

  it("guesses seniority from a new role only when unknown", () => {
    const m = mergePerson(person({ role: null, seniority: "other" }), row({ role: "Senior Associate" }), "s", NOW);
    expect(m.changes.seniority).toBe("associate");
  });

  it("merges source links without duplicates", () => {
    const m = mergePerson(
      person({ sourceUrls: ["https://trilegal.com/team/nikhil"] }),
      row({ sourceUrls: ["https://www.trilegal.com/team/nikhil/", "https://x.com/a"] }),
      "s",
      NOW,
    );
    expect(m.changes.sourceUrls).toEqual(["https://trilegal.com/team/nikhil", "https://x.com/a"]);
  });
});

describe("mergeOpportunity", () => {
  const opp: OpportunityRow = {
    ref: "r",
    title: "Summer internship",
    orgName: "JSA",
    type: "internship",
    arena: null,
    location: null,
    deadline: null,
    deadlineText: "Rolling",
    url: null,
    source: null,
    note: null,
    archived: false,
  };

  it("replaces text with a real date but never the reverse", () => {
    const existing = { ...opp, deadline: null, deadlineText: "Rolling" };
    expect(mergeOpportunity(existing, { ...opp, deadline: "2027-01-31", deadlineText: null })).toMatchObject({
      deadline: "2027-01-31",
      deadlineText: null,
    });
    const dated = { ...opp, deadline: "2027-01-31", deadlineText: null };
    expect(mergeOpportunity(dated, { ...opp, deadline: null, deadlineText: "Rolling" })).toEqual({});
  });

  it("can archive but never un-archive", () => {
    expect(mergeOpportunity({ ...opp, archived: false }, { ...opp, archived: true })).toEqual({ archived: true });
    expect(mergeOpportunity({ ...opp, archived: true }, { ...opp, archived: false })).toEqual({});
  });
});
