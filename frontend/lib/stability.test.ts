import { describe, it, expect } from "vitest";
import {
  compactResult,
  compareStability,
  drawStabilitySample,
  kappaOf,
  setupNotes,
  type CompactResult,
  type StabilityPaperData,
  type Verdict,
} from "./stability";

const criterion = (met: boolean | null, ...votes: [string, boolean | null, string?][]) => ({
  met,
  votes: votes.map(([provider, decision, model]) => ({
    provider,
    model: model ?? `${provider}-1`,
    decision,
  })),
});

describe("compactResult", () => {
  it("keeps whether each criterion was met and each vote, from either stored form", () => {
    expect(
      compactResult(
        [
          {
            criterion: "I1",
            decision: true,
            reasoning: "long text",
            voting_details: {
              votes: [
                { provider: "claude", model: "c", decision: true, reasoning: "x" },
                { provider: "openai", model: "o", decision: false, error: "timeout" },
              ],
            },
          },
        ],
        [{ criterion: "E1", fulfilled: false, undecided: true }],
      ),
    ).toEqual({
      inclusion: [
        {
          met: true,
          votes: [
            { provider: "claude", model: "c", decision: true },
            { provider: "openai", model: "o", decision: null },
          ],
        },
      ],
      exclusion: [{ met: null, votes: [] }],
    });
    // "Unclear" is an answer, a failed vote is not
    const unclear = { provider: "gemini", model: "g", decision: null };
    expect(
      compactResult(
        [{ criterion: "I1", undecided: true, voting_details: { votes: [unclear] } }],
        [],
      ),
    ).toEqual({
      inclusion: [{ met: null, votes: [{ ...unclear, unclear: true }] }],
      exclusion: [],
    });
    expect(compactResult(null, [])).toBeNull();
    expect(compactResult([], [])).toBeNull();
  });
});

describe("drawStabilitySample", () => {
  const candidates = [
    ...Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, verdict: "INCLUDE" as Verdict })),
    { id: "r0", verdict: "REVIEW" as Verdict },
    ...Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, verdict: "EXCLUDE" as Verdict })),
  ];

  it("draws half from the papers passed on and half from the excluded ones", () => {
    const draw = drawStabilitySample(candidates, 6, 42);
    expect(draw.passedOnPopulation).toBe(5);
    expect(draw.excludedPopulation).toBe(30);
    expect(draw.ids.filter((id) => !id.startsWith("e"))).toHaveLength(3);
    expect(draw.ids.filter((id) => id.startsWith("e"))).toHaveLength(3);
    // The same seed draws the same papers
    expect(drawStabilitySample(candidates, 6, 42).ids).toEqual(draw.ids);
  });

  it("fills up from the other group when one has too few papers", () => {
    const draw = drawStabilitySample(candidates, 20, 7);
    expect(draw.ids.filter((id) => !id.startsWith("e"))).toHaveLength(5);
    expect(draw.ids.filter((id) => id.startsWith("e"))).toHaveLength(15);
    expect(drawStabilitySample(candidates, 100, 7).ids).toHaveLength(35);
  });
});

describe("compareStability", () => {
  const first: CompactResult = {
    inclusion: [criterion(true, ["claude", true], ["openai", true])],
    exclusion: [criterion(false, ["claude", false], ["openai", false])],
  };
  const paper = (
    id: string,
    firstVerdict: Verdict,
    secondVerdict: Verdict | null,
    second: CompactResult | null = first,
    error: string | null = null,
  ): StabilityPaperData => ({
    sourceId: id,
    title: `Paper ${id}`,
    firstVerdict,
    firstResult: first,
    secondVerdict,
    secondResult: secondVerdict ? second : null,
    error,
  });
  const criteria = { inclusion: ["Long-horizon planning"], exclusion: ["Secondary study"] };

  it("compares the verdicts, by group and weighted to the study", () => {
    const report = compareStability(
      [
        paper("a", "INCLUDE", "INCLUDE"),
        paper("b", "REVIEW", "INCLUDE"),
        paper("c", "INCLUDE", "EXCLUDE"),
        paper("d", "EXCLUDE", "EXCLUDE"),
        paper("e", "EXCLUDE", "EXCLUDE"),
        paper("f", "EXCLUDE", "REVIEW"),
        paper("g", "EXCLUDE", null),
        paper("h", "EXCLUDE", null, null, "rate limit"),
      ],
      { passedOn: 30, excluded: 970 },
      criteria,
    );
    expect(report).toMatchObject({
      sample: 8,
      drawn: { passedOn: 3, excluded: 5 },
      screened: 6,
      failed: 1,
      waiting: 1,
    });
    expect(report.table.INCLUDE).toEqual({ INCLUDE: 1, REVIEW: 0, EXCLUDE: 1 });
    expect(report.table.EXCLUDE).toEqual({ INCLUDE: 0, REVIEW: 1, EXCLUDE: 2 });
    expect(report.sameVerdict).toMatchObject({ count: 3, total: 6 });
    expect(report.passedOnAgain).toMatchObject({ count: 2, total: 3 });
    expect(report.excludedAgain).toMatchObject({ count: 2, total: 3 });
    // 30 papers passed on, 2 of 3 again; 970 excluded, 2 of 3 again
    expect(report.weightedAgreement).toBeCloseTo((30 * (2 / 3) + 970 * (2 / 3)) / 1000);
    expect(report.weightedKappa).toBeCloseTo(kappaOf(20, 10, 970 / 3, (970 * 2) / 3)!);
    expect(report.changed.map((c) => [c.sourceId, c.first, c.second])).toEqual([
      ["b", "REVIEW", "INCLUDE"],
      ["c", "INCLUDE", "EXCLUDE"],
      ["f", "EXCLUDE", "REVIEW"],
    ]);
  });

  it("counts changed decisions by criterion and changed votes by model", () => {
    const second: CompactResult = {
      inclusion: [criterion(false, ["claude", false], ["openai", null])],
      exclusion: [criterion(null, ["claude", true], ["openai", false, "openai-2"])],
    };
    const report = compareStability(
      [paper("a", "INCLUDE", "EXCLUDE", second), paper("b", "INCLUDE", "INCLUDE")],
      { passedOn: 2, excluded: 0 },
      criteria,
    );
    expect(report.criteria).toEqual([
      {
        type: "inclusion",
        label: "I1",
        text: "Long-horizon planning",
        compared: 2,
        flipped: 1,
        undecided: 0,
      },
      {
        type: "exclusion",
        label: "E1",
        text: "Secondary study",
        compared: 1,
        flipped: 0,
        undecided: 1,
      },
    ]);
    expect(report.models).toEqual([
      { provider: "claude", model: "claude-1", compared: 4, flipped: 2, failed: 0 },
      { provider: "openai", model: "openai-1", compared: 2, flipped: 0, failed: 1 },
      { provider: "openai", model: "openai-1 -> openai-2", compared: 1, flipped: 0, failed: 0 },
    ]);
  });

  it("counts a change to or from unclear as a changed vote", () => {
    const votes = (decision: boolean | null) => [
      { provider: "claude", model: "c", decision, ...(decision === null ? { unclear: true } : {}) },
    ];
    const result = (decision: boolean | null): CompactResult => ({
      inclusion: [{ met: decision, votes: votes(decision) }],
      exclusion: [],
    });
    const entry = (id: string, before: boolean | null, after: boolean | null) => ({
      ...paper(id, "REVIEW", "REVIEW"),
      firstResult: result(before),
      secondResult: result(after),
    });
    const report = compareStability(
      [entry("a", null, null), entry("b", null, true), entry("c", false, null)],
      { passedOn: 3, excluded: 0 },
      { inclusion: ["A"], exclusion: [] },
    );
    expect(report.models).toEqual([
      { provider: "claude", model: "c", compared: 3, flipped: 2, failed: 0 },
    ]);
  });

  it("leaves out criteria that changed in number between the screenings", () => {
    const fewer: CompactResult = { inclusion: [], exclusion: first.exclusion };
    const report = compareStability(
      [paper("a", "INCLUDE", "INCLUDE", fewer)],
      { passedOn: 1, excluded: 0 },
      criteria,
    );
    expect(report.criteria.map((c) => c.label)).toEqual(["E1"]);
  });
});

describe("kappaOf", () => {
  it("is 1 for full agreement, 0 for chance and undefined when all agree on one side", () => {
    expect(kappaOf(5, 0, 0, 5)).toBe(1);
    expect(kappaOf(25, 25, 25, 25)).toBe(0);
    expect(kappaOf(10, 0, 0, 0)).toBeNull();
    expect(kappaOf(0, 0, 0, 0)).toBeNull();
  });
});

describe("setupNotes", () => {
  const config = {
    mode: "per_criterion",
    voting: true,
    promptFingerprint: "abc",
    models: [
      { provider: "openai", model: "gpt-5-mini" },
      { provider: "claude", model: "claude-haiku-4-5" },
    ],
  };

  it("says nothing when the two screenings ran with the same set-up", () => {
    expect(
      setupNotes([config, config], { ...config, models: [...config.models].reverse() }),
    ).toEqual([]);
  });

  it("names the models, the wording and the mode that differ", () => {
    const notes = setupNotes([config], {
      mode: "all_criteria",
      voting: true,
      promptFingerprint: "def",
      models: [{ provider: "openai", model: "gpt-5.2" }],
    });
    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatch(/models differ/);
    expect(notes[1]).toMatch(/abc first, def second/);
    expect(notes[2]).toMatch(/mode differs/);
  });

  it("says when the first set-up is not on record", () => {
    expect(setupNotes([null], config)[0]).toMatch(/not on record/);
  });
});
