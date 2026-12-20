import { describe, it, expect } from "vitest";
import { screeningOutcome } from "./screening-outcome";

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
