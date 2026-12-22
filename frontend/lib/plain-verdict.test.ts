import { describe, it, expect } from "vitest";
import { criterionName, plainVerdict, type PlainCriterion } from "./plain-verdict";

const vote = (decision: boolean | null, error?: string) => ({ decision, error: error ?? null });
const votes = (...v: ReturnType<typeof vote>[]) => ({ votingDetails: { votes: v } });

const c = (criterion: string, decision: boolean, extra: Partial<PlainCriterion> = {}) => ({
  criterion,
  decision,
  ...extra,
});

describe("criterionName", () => {
  it("numbers criteria by their order, or takes the label their text starts with", () => {
    expect(criterionName("Addresses long-horizon planning", "I", 1)).toEqual({
      label: "I2",
      text: "Addresses long-horizon planning",
    });
    expect(criterionName("IC 3 - Peer reviewed", "I", 0).label).toBe("IC3");
    expect(criterionName("(E4) Secondary study", "E", 0)).toEqual({
      label: "E4",
      text: "Secondary study",
    });
    expect(criterionName("E1: not in English", "E", 5).label).toBe("E1");
  });

  it("shortens long criteria at a word", () => {
    const name = criterionName(
      "The paper proposes or evaluates a hybrid architecture that combines symbolic planning with learned components",
      "I",
      0,
    );
    expect(name.text).toBe("The paper proposes or evaluates a hybrid architecture that combines…");
  });
});

describe("plainVerdict", () => {
  it("says nothing without results per criterion", () => {
    expect(plainVerdict(true, [], [])).toBeNull();
  });

  it("explains a kept paper, from one model", () => {
    expect(plainVerdict(true, [c("A", true), c("B", true)], [c("X", false)])).toBe(
      "The tool keeps this paper: it meets both inclusion criteria and not the exclusion criterion.",
    );
    expect(
      plainVerdict(
        true,
        [c("A", true), c("B", true), c("C", true)],
        [c("X", false), c("Y", false)],
      ),
    ).toBe(
      "The tool keeps this paper: it meets all 3 inclusion criteria and neither exclusion criterion.",
    );
  });

  it("names the criteria the models split on", () => {
    const sentence = plainVerdict(
      true,
      [
        c("A", true, votes(vote(true), vote(true), vote(true))),
        c("B", true, votes(vote(true), vote(false), vote(true))),
      ],
      [c("X", false, votes(vote(false), vote(false), vote(null, "timeout")))],
    );
    expect(sentence).toBe(
      "The tool keeps this paper: it meets both inclusion criteria and not the exclusion criterion. " +
        "The models decided every criterion unanimously except I2 (2 of 3 votes) and E1 (2 of 3 votes, 1 failed).",
    );
    expect(plainVerdict(true, [c("A", true, votes(vote(true), vote(true)))], [])).toBe(
      "The tool keeps this paper: it meets the inclusion criterion. The models decided it unanimously.",
    );
  });

  it("names what excluded a paper and how the models voted on it", () => {
    const sentence = plainVerdict(
      false,
      [
        c("Long-horizon planning", false, votes(vote(false), vote(false), vote(false))),
        c("B", true),
      ],
      [
        c("Not peer reviewed", true, votes(vote(true), vote(true), vote(false))),
        c("Z", false, { undecided: true, ...votes(vote(true), vote(false)) }),
      ],
    );
    expect(sentence).toBe(
      "The tool excludes this paper: it does not meet I1 (Long-horizon planning) and it meets E1 (Not peer reviewed). " +
        "The models decided I1 unanimously and E1 by 2 of 3 votes. " +
        "E2 stayed undecided, which does not change the outcome.",
    );
  });

  it("says when an exclusion rests on split votes alone", () => {
    expect(
      plainVerdict(false, [c("A", false, votes(vote(false), vote(true), vote(false)))], []),
    ).toBe(
      "The tool excludes this paper: it does not meet I1 (A). " +
        "The models decided I1 by 2 of 3 votes. So the exclusion rests on a split vote.",
    );
  });

  it("says why a paper was left for review", () => {
    expect(
      plainVerdict(
        false,
        [
          c("A", true),
          c("B", false, { undecided: true, ...votes(vote(true), vote(false), vote(null, "429")) }),
        ],
        [
          c("X", false, {
            undecided: true,
            ...votes(vote(true), vote(null, "a"), vote(null, "b")),
          }),
        ],
      ),
    ).toBe(
      "The tool leaves this paper to you: no criterion rules it out, but 2 stayed undecided: " +
        "I2 (B), where no answer has a majority (1 yes, 1 no, 1 failed); and E1 (X), where only 1 of 3 votes came back. " +
        "The other criteria all favor keeping it.",
    );
    const open =
      "The tool leaves this paper to you: no criterion rules it out, but one stayed undecided: ";
    const failed = { undecided: true, reasoning: "LLM error: timeout" };
    expect(plainVerdict(false, [c("A", false, failed)], [])).toBe(
      open + "I1 (A), where the model gave no usable answer.",
    );
    expect(plainVerdict(false, [c("A", false, { undecided: true })], [])).toBe(
      open + "I1 (A), where the model finds that the text leaves it open.",
    );
  });

  it("tells unclear papers from split votes", () => {
    const open =
      "The tool leaves this paper to you: no criterion rules it out, but one stayed undecided: ";
    const unclear = votes(vote(null), vote(null), vote(null));
    expect(plainVerdict(false, [c("A", false, { undecided: true, ...unclear })], [])).toBe(
      open + "I1 (A), where all models find that the text leaves it open.",
    );
    const divided = votes(vote(true), vote(null), vote(null));
    expect(plainVerdict(false, [c("A", false, { undecided: true, ...divided })], [])).toBe(
      open + "I1 (A), where no answer has a majority (1 yes, 2 unclear).",
    );
    expect(plainVerdict(true, [c("A", true, votes(vote(true), vote(true), vote(null)))], [])).toBe(
      "The tool keeps this paper: it meets the inclusion criterion. The models decided it by 2 of 3 votes.",
    );
  });

  it("reads analyses stored by the python service, in snake case", () => {
    expect(
      plainVerdict(
        false,
        [
          {
            criterion: "A",
            fulfilled: false,
            voting_details: { votes: [vote(false), vote(false)] },
          },
        ],
        [],
      ),
    ).toBe(
      "The tool excludes this paper: it does not meet I1 (A). The models decided I1 unanimously.",
    );
  });
});
