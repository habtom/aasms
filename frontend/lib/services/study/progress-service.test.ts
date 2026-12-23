import { describe, it, expect } from "vitest";
import { studySteps, type ProgressCounts } from "./progress-service";

const counts = (over: Partial<ProgressCounts> = {}): ProgressCounts => ({
  questions: 3,
  criteria: 6,
  facets: 4,
  papers: 0,
  readers: [],
  rounds: 0,
  roundOpen: false,
  notScreened: 0,
  abstractReview: 0,
  textReady: 0,
  textMissing: 0,
  withoutText: 0,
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

  it("offers a pilot and snowballing, which nothing waits for", () => {
    expect(step("pilot", { papers: 50 })).toMatchObject({
      optional: true,
      state: "waiting",
      next: { text: "Draw a sample to read", href: "read" },
    });
    const readers = [
      { name: "Ada", papers: 50 },
      { name: "Ben", papers: 48 },
    ];
    expect(step("pilot", { papers: 50, readers })).toMatchObject({
      state: "done",
      detail: "Ada and Ben decided on up to 50 papers on their own",
    });
    expect(step("snowball", { included: 4 }).next?.text).toBe("Start from 4 papers");
    expect(step("snowball", { included: 4, rounds: 2, roundOpen: true })).toMatchObject({
      state: "active",
      next: { text: "Go on with round 2" },
    });
    expect(step("snowball", { included: 4, rounds: 2 })).toMatchObject({
      state: "done",
      next: null,
    });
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
    // A scan is not ready to be screened, and the step is not done without it
    expect(next({ textMissing: 2, withoutText: 1 })).toBe("Get the PDFs of 2 papers");
    expect(step("fullText", { included: 7, withoutText: 1 })).toMatchObject({
      state: "active",
      done: 7,
      total: 8,
      detail: "7 of 8 papers decided, 7 included, 1 with a file that holds no text",
      next: { text: "See 1 paper without text", href: "sources/pdfs" },
    });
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
