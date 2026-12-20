import { describe, it, expect } from "vitest";
import { analysisVerdict, criterionAgreementLabel, screeningOutcome } from "./screening-outcome";

const base = { confidence: 0.8, reasoning: "r" };

describe("screeningOutcome", () => {
  it("follows the verdict when the screening decided", () => {
    expect(screeningOutcome({ ...base, is_relevant: true })).toBe("include");
    expect(screeningOutcome({ ...base, is_relevant: false })).toBe("exclude");
    expect(screeningOutcome({ ...base, is_relevant: false, needs_review: false })).toBe("exclude");
  });

  it("sends a paper to review instead of excluding it when no decision was reached", () => {
    expect(screeningOutcome({ ...base, is_relevant: false, needs_review: true })).toBe("review");
  });
});

describe("analysisVerdict", () => {
  const met = { decision: true };
  const notMet = { decision: false };
  const undecided = { decision: false, undecided: true };

  it("follows a positive recommendation", () => {
    expect(analysisVerdict(true, [met], [notMet])).toBe("include");
  });

  it("reads a negative recommendation with an undecided criterion as review", () => {
    expect(analysisVerdict(false, [met, undecided], [notMet])).toBe("review");
    expect(analysisVerdict(false, [met], [undecided])).toBe("review");
  });

  it("keeps an exclusion that a decided criterion settles on its own", () => {
    expect(analysisVerdict(false, [notMet, undecided], [])).toBe("exclude");
    expect(analysisVerdict(false, [undecided], [met])).toBe("exclude");
  });

  it("reads older analyses without the flag as before", () => {
    expect(analysisVerdict(false, [{ fulfilled: false }], [])).toBe("exclude");
  });
});

describe("criterionAgreementLabel", () => {
  const ok = { error: null };
  const failed = { error: "timeout" };

  it("calls a vote unanimous only when every model voted", () => {
    expect(criterionAgreementLabel([ok, ok, ok], 3, 1)).toBe("Unanimous");
    expect(criterionAgreementLabel([ok, ok, failed], 2, 1)).toBe("2/3, 1 failed");
  });

  it("shows the majority of a split vote", () => {
    expect(criterionAgreementLabel([ok, ok, ok], 2, 2 / 3)).toBe("2/3");
  });

  it("shows nothing with fewer than two valid votes", () => {
    expect(criterionAgreementLabel([ok, failed, failed], 0, 0)).toBeNull();
  });
});
