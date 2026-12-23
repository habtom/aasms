import { describe, it, expect } from "vitest";
import {
  isAnalyzing,
  isExcluded,
  isIncluded,
  isPending,
  missesPdf,
  needsPdf,
  needsReview,
  readyForFullText,
  waitsWithoutText,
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
    // An imported paper is marked as lacking its PDF, but is not asked for it before it is kept
    expect(groupsOf({ status: "ANALYZING_INCLUSION", needsPdf: true })).toEqual(["isAnalyzing"]);
  });

  it("sends kept papers with a text to the full-text screening", () => {
    const kept = {
      status: "PENDING",
      needsPdf: false,
      storagePath: "study/paper.pdf",
      hasPdf: true,
    };
    expect(readyForFullText(kept)).toBe(true);
    expect(readyForFullText({ ...kept, storagePath: "study/page.html", hasPdf: false })).toBe(true);
    expect(readyForFullText({ ...kept, storagePath: null, hasPdf: false })).toBe(false);
    expect(readyForFullText({ ...kept, finalDecision: "INCLUDE" })).toBe(false);
    expect(readyForFullText({ ...kept, status: "NEEDS_REVIEW" })).toBe(false);
  });

  it("keeps a paper whose stored file holds no text waiting, and names it", () => {
    const kept = {
      status: "PENDING",
      needsPdf: false,
      storagePath: "study/paper.pdf",
      hasPdf: true,
    };
    // A scan is nothing to screen: no model is asked about it
    const scan = { ...kept, withoutText: true };
    expect(readyForFullText(scan)).toBe(false);
    expect(waitsWithoutText(scan)).toBe(true);
    expect(waitsWithoutText(kept)).toBe(false);
    expect(waitsWithoutText({ ...kept, withoutText: false })).toBe(false);
    // Only while it waits for its full text: a person may have read the scan and decided
    expect(waitsWithoutText({ ...scan, finalDecision: "INCLUDE" })).toBe(false);
    expect(waitsWithoutText({ ...scan, status: "INCLUDED" })).toBe(false);
    expect(waitsWithoutText({ ...scan, status: "EXCLUDED" })).toBe(false);
  });

  it("follows a person's decision whatever the status says", () => {
    expect(groupsOf({ status: "NEEDS_REVIEW", finalDecision: "INCLUDE" })).toEqual(["isIncluded"]);
    expect(groupsOf({ status: "NEEDS_REVIEW", finalDecision: "EXCLUDE" })).toEqual(["isExcluded"]);
    expect(groupsOf({ status: "CLASSIFIED", finalDecision: "INCLUDE" })).toEqual(["isIncluded"]);
  });

  it("misses the PDFs of papers that passed title and abstract, and of no others", () => {
    expect(missesPdf({ status: "PENDING", needsPdf: true })).toBe(true);
    expect(missesPdf({ status: "INCLUDED" })).toBe(true);
    expect(missesPdf({ status: "NEEDS_REVIEW", needsPdf: false })).toBe(false);
    expect(missesPdf({ status: "ANALYZING_INCLUSION", needsPdf: true })).toBe(false);
    expect(missesPdf({ status: "EXCLUDED", needsPdf: true })).toBe(false);
    // There is something to read already: the PDF, or the page of a website
    const stored = { hasPdf: true, storagePath: "studies/s/sources/p.pdf" };
    expect(missesPdf({ status: "INCLUDED", ...stored })).toBe(false);
    expect(missesPdf({ status: "INCLUDED", type: "BLOG_POST" })).toBe(false);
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
