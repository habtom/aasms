import { describe, it, expect } from "vitest";
import {
  cohensKappa,
  evaluateScreening,
  excludingCriteria,
  findReferenceColumns,
  matchReferenceRows,
  parseHumanDecision,
  wilson,
  type EvaluationPair,
} from "./evaluation";

describe("parseHumanDecision", () => {
  it("reads the usual ways of writing keep and exclude", () => {
    for (const v of ["Include", "kept", "YES", "1", " keep "]) {
      expect(parseHumanDecision(v)).toBe("INCLUDE");
    }
    for (const v of ["exclude", "Excluded", "no", "0"]) {
      expect(parseHumanDecision(v)).toBe("EXCLUDE");
    }
    for (const v of ["Unsure", "unclear", "?", "Maybe"]) {
      expect(parseHumanDecision(v)).toBe("UNCERTAIN");
    }
    expect(parseHumanDecision("later")).toBeNull();
    expect(parseHumanDecision("")).toBeNull();
  });
});

describe("findReferenceColumns", () => {
  it("finds DOI, title and decision by their headers", () => {
    expect(findReferenceColumns(["DOI", "Title", "Final decision"])).toEqual({
      doi: 0,
      title: 1,
      decision: 2,
    });
    expect(findReferenceColumns(["Titel", "Entscheidung"])).toEqual({
      doi: -1,
      title: 0,
      decision: 1,
    });
  });

  it("says what is missing", () => {
    expect(findReferenceColumns(["Title", "Notes"])).toEqual({
      error: expect.stringMatching(/no decision column/),
    });
    expect(findReferenceColumns(["Decision"])).toEqual({
      error: expect.stringMatching(/"DOI" or "Title"/),
    });
  });
});

describe("matchReferenceRows", () => {
  const papers = [
    { id: "a", doi: "10.1145/abc", title: "Hybrid Planning for Agents" },
    { id: "b", doi: null, title: "Long-horizon tasks: a survey" },
    { id: "c", doi: null, title: "Same title" },
    { id: "d", doi: null, title: "Same Title" },
  ];
  const columns = { doi: 0, title: 1, decision: 2 };

  it("matches by DOI first, then by title, and reports the rest", () => {
    const result = matchReferenceRows(
      [
        ["https://doi.org/10.1145/ABC", "Another wording", "include"],
        ["", "LONG-HORIZON TASKS - A SURVEY", "exclude"],
        ["", "Same title", "include"],
        ["", "Not in the study", "exclude"],
        ["", "Hybrid planning for agents", "see comment"],
        ["10.1145/abc", "", "exclude"],
      ],
      columns,
      papers,
    );

    expect(result.matched).toEqual([
      { sourceId: "a", decision: "INCLUDE" },
      { sourceId: "b", decision: "EXCLUDE" },
    ]);
    expect(result.ambiguous).toEqual(["Same title"]);
    expect(result.unmatched).toEqual(["Not in the study"]);
    expect(result.unrecognized).toEqual([{ row: 6, value: "see comment" }]);
    expect(result.repeated).toBe(1);
  });
});

describe("wilson", () => {
  it("gives the usual interval, also at 100%", () => {
    const r = wilson(73, 76)!;
    expect(r.value).toBeCloseTo(0.9605, 4);
    expect(r.low).toBeCloseTo(0.8903, 3);
    expect(r.high).toBeCloseTo(0.9865, 3);
    const all = wilson(10, 10)!;
    expect(all.high).toBe(1);
    expect(all.low).toBeCloseTo(0.7225, 3);
    expect(wilson(0, 0)).toBeNull();
  });
});

describe("cohensKappa", () => {
  it("matches a hand computation", () => {
    // po = 0.85, pe = 0.5*0.55 + 0.5*0.45 = 0.5, kappa = 0.7
    const k = cohensKappa(40, 10, 5, 45)!;
    expect(k.value).toBeCloseTo(0.7, 6);
    expect(k.low).toBeLessThan(0.7);
    expect(k.high).toBeGreaterThan(0.7);
  });

  it("is undefined when both raters always say the same one thing", () => {
    expect(cohensKappa(10, 0, 0, 0)).toBeNull();
    expect(cohensKappa(0, 0, 0, 0)).toBeNull();
  });
});

describe("evaluateScreening", () => {
  const pairs = (human: "INCLUDE" | "EXCLUDE", tool: EvaluationPair["tool"], n: number) =>
    Array.from({ length: n }, () => ({ human, tool }));

  it("counts a paper sent to review as passed on to the person", () => {
    const result = evaluateScreening([
      ...pairs("INCLUDE", "INCLUDE", 70),
      ...pairs("INCLUDE", "REVIEW", 3),
      ...pairs("INCLUDE", "EXCLUDE", 3),
      ...pairs("EXCLUDE", "INCLUDE", 30),
      ...pairs("EXCLUDE", "REVIEW", 10),
      ...pairs("EXCLUDE", "EXCLUDE", 160),
      ...pairs("EXCLUDE", null, 4),
    ]);

    expect(result.compared).toBe(276);
    expect(result.notScreened).toBe(4);
    expect(result.table.INCLUDE).toEqual({ INCLUDE: 70, REVIEW: 3, EXCLUDE: 3 });
    expect(result.recall).toMatchObject({ count: 73, total: 76 });
    expect(result.passedOnOfExcluded).toMatchObject({ count: 40, total: 200 });
    expect(result.precision).toMatchObject({ count: 73, total: 113 });
    expect(result.excludedByTool).toMatchObject({ count: 163, total: 276 });
    expect(result.agreement).toMatchObject({ count: 233, total: 276 });
    expect(result.kappa!.value).toBeGreaterThan(0.6);
  });
});

describe("excludingCriteria", () => {
  it("names the criteria that ruled a paper out, not the undecided ones", () => {
    expect(
      excludingCriteria({
        inclusionCriteria: [
          { criterion: "IC1", decision: true, reasoning: "fits" },
          { criterion: "IC2", decision: false, reasoning: "no planning" },
          { criterion: "IC3", decision: false, undecided: true },
        ],
        exclusionCriteria: [{ criterion: "EC1", fulfilled: true, reasoning: "a survey" }],
      }),
    ).toEqual([
      { type: "inclusion", criterion: "IC2", reasoning: "no planning" },
      { type: "exclusion", criterion: "EC1", reasoning: "a survey" },
    ]);
    expect(excludingCriteria(null)).toEqual([]);
  });
});
