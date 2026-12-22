import { describe, it, expect } from "vitest";
import { studySteps, type ProgressCounts } from "./progress-service";

const counts = (over: Partial<ProgressCounts> = {}): ProgressCounts => ({
  questions: 3,
  criteria: 6,
  facets: 4,
  papers: 0,
  notScreened: 0,
  abstractReview: 0,
  textReady: 0,
  textMissing: 0,
  textReview: 0,
  textExcluded: 0,
  included: 0,
  classified: 0,
  toCheck: 0,
  ...over,
});
const step = (key: string, over: Partial<ProgressCounts>) =>
  studySteps(counts(over)).find((s) => s.key === key)!;

describe("studySteps", () => {
  it("leads from the plan to the import", () => {
    expect(step("plan", { questions: 0 })).toMatchObject({
      state: "active",
      next: { href: "parameters" },
    });
    expect(step("collect", {})).toMatchObject({ state: "waiting", next: { href: "sources/add" } });
  });

  it("is done with title and abstract when every paper is decided", () => {
    // The calibration: 276 papers screened, some of them left to a person
    const open = step("abstract", { papers: 276, abstractReview: 30, textMissing: 113 });
    expect(open).toMatchObject({ state: "active", done: 246, total: 276 });
    expect(open.next).toEqual({
      text: "Read 30 papers the tool left open",
      href: "read/papers?open=1",
    });
    expect(step("abstract", { papers: 276, textMissing: 113 })).toMatchObject({
      state: "done",
      detail: "276 of 276 papers decided",
      next: null,
    });
  });

  it("asks for what the full text needs most", () => {
    const next = (over: Partial<ProgressCounts>) => step("fullText", over).next?.text;
    expect(next({ textMissing: 2 })).toBe("Get the PDFs of 2 papers");
    expect(next({ textMissing: 2, textReady: 1 })).toBe("Screen the text of 1 paper");
    expect(next({ textMissing: 2, textReady: 1, textReview: 3 })).toMatch(/^Read 3 papers/);
    expect(step("fullText", { included: 8, textExcluded: 2 })).toMatchObject({
      state: "done",
      done: 10,
      total: 10,
    });
  });

  it("counts the classification as done only when nothing is left to check", () => {
    expect(step("classify", { included: 5, classified: 3 }).next?.text).toBe("Classify 2 papers");
    expect(step("classify", { included: 5, classified: 5, toCheck: 7 })).toMatchObject({
      state: "active",
      next: { text: "Check 7 answers", href: "classification/check" },
    });
    expect(step("classify", { included: 5, classified: 5 }).state).toBe("done");
    expect(step("results", { included: 5, classified: 3 }).detail).toMatch(/^Preliminary: 2/);
  });
});
