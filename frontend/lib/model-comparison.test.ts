import { describe, expect, it } from "vitest";
import { compareModels } from "./model-comparison";
import type { CompactCriterion, CompactVote } from "./stability";

type Answer = boolean | "unclear" | "failed";

/** One criterion with the answers of the models a, b, c, and what the vote decided */
const criterion = (met: boolean | null, ...answers: Answer[]): CompactCriterion => ({
  met,
  votes: answers.map((answer, i): CompactVote => {
    const who = { provider: "p", model: "abc"[i] };
    if (answer === "unclear") return { ...who, decision: null, unclear: true };
    return { ...who, decision: answer === "failed" ? null : answer };
  }),
});

const no = criterion(false, false, false, false);
const yes = criterion(true, true, true, true);

describe("each model on its own", () => {
  it("applies the rule of the screening to one model's answers", () => {
    const models = compareModels([
      // Two of three keep it; c alone would have lost it
      {
        human: "INCLUDE",
        result: { inclusion: [yes, criterion(true, true, true, false)], exclusion: [no] },
      },
      // b found it unclear and c failed: they would leave it for a person
      {
        human: "UNCERTAIN",
        result: { inclusion: [yes, criterion(null, true, "unclear", "failed")], exclusion: [no] },
      },
      // An exclusion criterion that is met rules a paper out, and wins over an open one
      {
        human: "EXCLUDE",
        result: {
          inclusion: [criterion(null, "unclear", true, "unclear")],
          exclusion: [criterion(true, true, false, true)],
        },
      },
    ]);

    expect(models.map((m) => m.model)).toEqual(["a", "b", "c"]);
    const [a, b, c] = models;
    expect(a.evaluation).toMatchObject({ compared: 3, recall: { count: 2, total: 2 } });
    expect(a.evaluation.table.EXCLUDE.EXCLUDE).toBe(1);
    expect(b.evaluation.table).toMatchObject({
      INCLUDE: { INCLUDE: 1 },
      UNCERTAIN: { REVIEW: 1 },
      EXCLUDE: { INCLUDE: 1 },
    });
    expect(c.evaluation).toMatchObject({ recall: { count: 1, total: 2 } });
    expect(c.evaluation.table.UNCERTAIN.REVIEW).toBe(1);

    // Votes: a paper with three criteria twice, and one with two
    expect(a).toMatchObject({ votes: 8, unclear: 1, failed: 0, compared: 6, against: 0 });
    expect(b).toMatchObject({ votes: 8, unclear: 1, failed: 0, compared: 6, against: 1 });
    expect(c).toMatchObject({ votes: 8, unclear: 1, failed: 1, compared: 6, against: 1 });
  });

  it("leaves out papers a model did not vote on, and says nothing about one model", () => {
    const alone = { inclusion: [criterion(true, true)], exclusion: [] };
    expect(compareModels([{ human: "INCLUDE", result: alone }])).toEqual([]);
    expect(compareModels([{ human: "INCLUDE", result: null }])).toEqual([]);

    const both = { inclusion: [criterion(null, true, false)], exclusion: [] };
    const [a, b] = compareModels([
      { human: "INCLUDE", result: alone },
      { human: "INCLUDE", result: both },
    ]);
    expect([a.evaluation.compared, b.evaluation.compared]).toEqual([2, 1]);
  });
});
