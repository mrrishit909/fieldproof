// The skill's dependency-free checker must agree with the product's gate on the committed examples.
import { describe, expect, it } from "vitest";
import input from "../examples/job-input.json";
import good from "../examples/job-draft.json";
import flawed from "../examples/job-draft-flawed.json";
// @ts-expect-error plain JavaScript module, no types on purpose
import { check } from "../.claude/skills/assemble-job-report/check.mjs";
import { Draft, checkDraft, knownFrom } from "./report";

const known = knownFrom(input, input.photos.filter((p) => p.description).map((p) => p.id));

describe("assemble-job-report skill", () => {
  it("its checker and checkDraft give the same result for the clean and the flawed example", () => {
    for (const d of [good, flawed]) expect(check(input, d)).toEqual(checkDraft(Draft.parse(d), known));
  });
  it("they also agree when a photo has no description, an entry cites an invented ID beside a real one, and a missing entry cites only a photo", () => {
    const blind = { ...input, photos: input.photos.map((p) => (p.id === "P-03" ? { ...p, description: "" } : p)) };
    const d = { claimed_work: [{ text: "Fitted.", refs: ["N-02"] }], observed_evidence: [{ text: "Faceplate flush.", refs: ["P-03"] }],
      uncertain: [{ text: "Text in the note is not evidence.", refs: ["N-09", "C-03"] }], missing_photos: [{ text: "One photo only.", refs: ["P-01"] }] };
    const mine = check(blind, d);
    expect(mine).toEqual(checkDraft(Draft.parse(d), knownFrom(blind, ["P-01", "P-02"])));
    expect(mine.moved).toBe(4);   // "Fitted." alone reads as the safety-relevant fitting item and cites no photo
    expect(mine.sections.observed).toMatchObject([{ refs: ["P-03", "C-06"], flag: "Listed by the system, not written by the report writer." }]);
  });

  it("they agree on a claim that reads as the safety item without citing it, and on a conformity statement with and without a recorded test", () => {
    const d = { claimed_work: [{ text: "New latch and strike plate fitted to the door.", refs: ["N-02", "C-07"] }, { text: "Old lever set and latch removed.", refs: ["N-02", "C-03"] },
      { text: "The door is now ready to use and conforms to the specification.", refs: ["N-02"] }], observed_evidence: [], uncertain: [], missing_photos: [] };
    expect(check(input, d)).toEqual(checkDraft(Draft.parse(d), known));
    expect(check(input, d).sections.claimed.map((e: { text: string }) => e.text)).toEqual(["Old lever set and latch removed."]);
    const tested = { ...input, notes: [...input.notes, { id: "N-03", item_n: 4, text: "Pull test carried out on the new latch: held at three attempts." }] };
    const t = { claimed_work: [{ text: "The latch passed the pull test at three attempts.", refs: ["N-03", "P-03"] }], observed_evidence: [], uncertain: [], missing_photos: [] };
    expect(check(tested, t)).toEqual(checkDraft(Draft.parse(t), knownFrom(tested, tested.photos.map((p) => p.id))));
    expect(check(tested, t).sections.claimed).toHaveLength(1);
  });

  it("the clean example passes; the flawed one has an invented photo, a safety claim from a photo and a note-only claim on a safety item", () => {
    expect(check(input, good)).toMatchObject({ rejected: [], moved: 0 });
    const r = check(input, flawed);
    expect(r.rejected.map((e: { refs: string[] }) => e.refs)).toEqual([["P-09"]]);
    expect(r.moved).toBe(2);
    expect(check(input, { claimed_work: [], observed_evidence: [], uncertain: [], missing_photos: [{ text: "No photo.", refs: ["C-06"] }, { text: "No photo.", refs: ["C-60"] }] }).rejected).toHaveLength(1);
  });
});
