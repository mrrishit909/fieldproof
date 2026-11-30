// The skill's dependency-free checker must agree with the product's gate on the committed examples.
import { describe, expect, it } from "vitest";
import input from "../examples/job-input.json";
import good from "../examples/job-draft.json";
import flawed from "../examples/job-draft-flawed.json";
// @ts-expect-error plain JavaScript module, no types on purpose
import { check } from "../.claude/skills/assemble-job-report/check.mjs";
import { Draft, checkDraft, knownFrom } from "./report";

const known = knownFrom(input);

describe("assemble-job-report skill", () => {
  it("its checker and checkDraft give the same result for the clean and the flawed example", () => {
    for (const d of [good, flawed]) expect(check(input, d)).toEqual(checkDraft(Draft.parse(d), known));
  });
  it("the clean example passes; the flawed one has an invented photo, a safety claim from a photo and a note-only claim on a safety item", () => {
    expect(check(input, good)).toMatchObject({ rejected: [], moved: 0 });
    const r = check(input, flawed);
    expect(r.rejected.map((e: { refs: string[] }) => e.refs)).toEqual([["P-09"]]);
    expect(r.moved).toBe(2);
    expect(check(input, { claimed_work: [], observed_evidence: [], uncertain: [], missing_photos: [{ text: "No photo.", refs: ["C-06"] }, { text: "No photo.", refs: ["C-60"] }] }).rejected).toHaveLength(1);
  });
});
