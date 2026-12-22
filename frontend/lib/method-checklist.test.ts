import { describe, expect, it } from "vitest";
import { actionRatio, METHOD_ACTIONS, rubricScores } from "./method-checklist";

const scores = (...taken: string[]) =>
  Object.fromEntries(rubricScores(new Set(taken)).map((r) => [r.key, r.score]));

describe("the checklist of Petersen et al. (2015)", () => {
  it("has their 26 actions", () => {
    expect(METHOD_ACTIONS).toHaveLength(26);
    expect(new Set(METHOD_ACTIONS.map((a) => a.key)).size).toBe(26);
  });

  it("gives their own study the scores and the ratio they report", () => {
    // The actions ticked in their Table 8, and the scores in bold in Tables 9 to 13
    const own = [
      "motivate",
      "questions",
      "snowballing",
      "database",
      "pico",
      "test-set",
      "second-extractor",
      "validity",
    ];
    expect(Math.round(actionRatio(new Set(own)) * 100)).toBe(31);
    expect(scores(...own)).toEqual({
      need: 1,
      strategy: 1,
      evaluation: 1,
      extraction: 1,
      validity: 1,
    });
  });

  it("scores each rubric by its levels", () => {
    expect(scores()).toEqual({ need: 0, strategy: 0, evaluation: 0, extraction: 0, validity: 0 });
    expect(scores("questions")).toMatchObject({ need: 0 });
    expect(scores("motivate", "questions", "audience")).toMatchObject({ need: 2 });
    expect(scores("snowballing", "manual", "database")).toMatchObject({ strategy: 2 });
    expect(scores("test-set", "decision-rules")).toMatchObject({ evaluation: 2 });
    expect(scores("research-type", "research-method")).toMatchObject({ extraction: 0 });
    expect(scores("research-type", "research-method", "obscure")).toMatchObject({ extraction: 2 });
    const all = METHOD_ACTIONS.map((a) => a.key);
    expect(scores(...all)).toEqual({
      need: 2,
      strategy: 2,
      evaluation: 3,
      extraction: 3,
      validity: 1,
    });
  });
});
