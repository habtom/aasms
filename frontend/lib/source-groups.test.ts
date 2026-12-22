import { describe, it, expect } from "vitest";
import {
  isAnalyzing,
  isExcluded,
  isIncluded,
  isPending,
  missesPdf,
  needsPdf,
  needsReview,
  statusWords,
  type GroupedSource,
} from "./source-groups";

const GROUPS = { isExcluded, needsReview, isIncluded, needsPdf, isPending, isAnalyzing };
const groupsOf = (s: GroupedSource) =>
  Object.entries(GROUPS)
    .filter(([, test]) => test(s))
    .map(([name]) => name);

describe("source groups", () => {
  it("puts each outcome of the title and abstract screening in its own group", () => {
    expect(groupsOf({ status: "PENDING", needsPdf: true })).toEqual(["needsPdf"]);
    expect(groupsOf({ status: "EXCLUDED" })).toEqual(["isExcluded"]);
    // A paper the tool left open is not included: it once showed as "Included"
    expect(groupsOf({ status: "NEEDS_REVIEW", needsPdf: false })).toEqual(["needsReview"]);
    expect(groupsOf({ status: "ANALYZING_INCLUSION" })).toEqual(["isAnalyzing"]);
  });

  it("follows a person's decision whatever the status says", () => {
    expect(groupsOf({ status: "NEEDS_REVIEW", finalDecision: "INCLUDE" })).toEqual(["isIncluded"]);
    expect(groupsOf({ status: "NEEDS_REVIEW", finalDecision: "EXCLUDE" })).toEqual(["isExcluded"]);
    expect(groupsOf({ status: "CLASSIFIED", finalDecision: "INCLUDE" })).toEqual(["isIncluded"]);
  });

  it("looks for the PDFs of all papers but the excluded ones", () => {
    expect(missesPdf({ status: "NEEDS_REVIEW", hasPdf: false })).toBe(true);
    expect(missesPdf({ status: "PENDING", hasPdf: true })).toBe(false);
    expect(missesPdf({ status: "EXCLUDED", hasPdf: false })).toBe(false);
  });
});

describe("statusWords", () => {
  it("says where a paper stands in the words of the tabs", () => {
    const words = (status: string, more: object = {}) => statusWords({ status, ...more });
    expect(words("PENDING")).toBe("Pending");
    expect(words("PENDING", { screeningVerdict: "INCLUDE" })).toBe("Kept");
    expect(words("PENDING", { needsPdf: true })).toBe("Kept");
    expect(words("NEEDS_REVIEW", { screeningVerdict: "REVIEW" })).toBe("Needs review");
    expect(words("PENDING", { finalDecision: "EXCLUDE" })).toBe("Excluded");
    expect(words("CLASSIFIED", { finalDecision: "INCLUDE" })).toBe("Classified");
    expect(words("INCLUDED")).toBe("Included");
    expect(words("ANALYZING_INCLUSION")).toBe("Not screened yet");
  });
});
