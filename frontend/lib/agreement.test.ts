import { describe, it, expect } from "vitest";
import {
  agreementOf,
  applyRule,
  kappaOfTable,
  kappaFigure,
  kappaWord,
  pairLetter,
  ruleOutcome,
  type PaperPair,
} from "./agreement";

const I = "INCLUDE" as const;
const U = "UNCERTAIN" as const;
const X = "EXCLUDE" as const;
const pair = (id: string, first: PaperPair["first"], second: PaperPair["second"]): PaperPair => ({
  sourceId: id,
  first,
  second,
  consensus: null,
});

describe("pairLetter", () => {
  it("names every pair as in Petersen et al. 2015, whoever came first", () => {
    expect([
      pairLetter(I, I),
      pairLetter(U, I),
      pairLetter(U, U),
      pairLetter(X, I),
      pairLetter(U, X),
      pairLetter(X, X),
    ]).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(pairLetter(I, X)).toBe(pairLetter(X, I));
  });
});

describe("kappaOfTable", () => {
  it("matches a worked example with three categories", () => {
    // Observed 0.7; expected 0.5*0.45 + 0.3*0.35 + 0.2*0.2 = 0.37
    const kappa = kappaOfTable([
      [35, 10, 5],
      [8, 20, 2],
      [2, 5, 13],
    ])!;
    const observed = 68 / 100;
    const expected = 0.5 * 0.45 + 0.3 * 0.35 + 0.2 * 0.2;
    expect(kappa.value).toBeCloseTo((observed - expected) / (1 - expected), 10);
    expect(kappa.low).toBeLessThan(kappa.value);
  });

  it("is not defined without papers or when both always say the same one thing", () => {
    expect(kappaOfTable([[0]])).toBeNull();
    expect(
      kappaOfTable([
        [5, 0],
        [0, 0],
      ]),
    ).toBeNull();
  });

  it("has a word for each range", () => {
    // A hair below zero is zero, in figures and words
    expect([-0.004, 0.004, -0.006, 1].map(kappaFigure)).toEqual(["0.00", "0.00", "-0.01", "1.00"]);
    expect(kappaWord(-0.004)).toBe("slight");
    expect([-0.1, 0.1, 0.3, 0.5, 0.7, 0.9].map(kappaWord)).toEqual([
      "less than chance",
      "slight",
      "fair",
      "moderate",
      "substantial",
      "almost perfect",
    ]);
  });
});

describe("two reviewers", () => {
  const papers = [
    pair("a", I, I),
    pair("b", I, U),
    pair("c", U, U),
    pair("d", X, I),
    pair("e", U, X),
    pair("f", X, X),
    pair("g", X, X),
  ];

  it("counts the pairs and both kappas", () => {
    const agreement = agreementOf(papers);
    expect(agreement.pairs).toEqual({ A: 1, B: 1, C: 1, D: 1, E: 1, F: 2 });
    expect(agreement.table).toEqual([
      [1, 1, 0],
      [0, 1, 1],
      [1, 0, 2],
    ]);
    expect(agreement.same).toBe(4);
    // Going on or not: 3 both, 1 first only (e), 1 second only (d), 2 neither
    expect(agreement.kappaPassedOn!.value).toBeCloseTo((5 / 7 - 25 / 49) / (1 - 25 / 49), 10);
  });

  it("lets only what both exclude drop out with the most inclusive rule", () => {
    expect(applyRule("inclusive", papers)).toEqual({
      on: ["a", "b", "c", "d", "e"],
      out: ["f", "g"],
      discuss: [],
    });
  });

  it("leaves disagreements to a discussion, whose result settles the paper", () => {
    expect(applyRule("discuss", papers)).toEqual({
      on: ["a", "b", "c"],
      out: ["f", "g"],
      discuss: ["d", "e"],
    });
    expect(ruleOutcome("discuss", { ...papers[3], consensus: X })).toBe("OUT");
    expect(ruleOutcome("inclusive", { ...papers[4], consensus: X })).toBe("OUT");
    expect(ruleOutcome("discuss", { ...papers[5], consensus: U })).toBe("ON");
  });
});
