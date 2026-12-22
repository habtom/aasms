import { describe, it, expect } from "vitest";
import { countCauses, isDifferenceCause } from "./differences";
import { wordingNumbers, decidingCriteria } from "./services/screening/evaluation-service";

describe("countCauses", () => {
  it("counts each cause in a fixed order, and what has none last", () => {
    expect(
      countCauses([{ cause: null }, { cause: "TOOL" }, { cause: "WORDING" }, { cause: "TOOL" }]),
    ).toEqual([
      { cause: "WORDING", count: 1 },
      { cause: "TOOL", count: 2 },
      { cause: "none", count: 1 },
    ]);
    expect(isDifferenceCause("OTHER")).toBe(false);
  });
});

describe("wordingNumbers", () => {
  it("gives the same number to runs with the same criteria", () => {
    const run = (id: string, criterion: string) => ({
      id,
      criteria: { inclusionCriteria: [criterion], exclusionCriteria: [] },
    });
    const numbers = wordingNumbers([run("a", "x"), run("b", "y"), run("c", "x"), run("d", "z")]);
    expect([...numbers.values()]).toEqual([1, 2, 1, 3]);
  });
});

describe("decidingCriteria", () => {
  const criteria = { inclusionCriteria: ["Plans", "Hybrid"], exclusionCriteria: ["IC9: Survey"] };
  const result = {
    inclusion: [
      { met: true, votes: [] },
      { met: false, votes: [] },
    ],
    exclusion: [{ met: null, votes: [] }],
  };

  it("names what excluded a paper, or what stayed open", () => {
    expect(decidingCriteria(result, criteria, "EXCLUDE")).toEqual([
      { type: "inclusion", label: "I2", text: "Hybrid", open: false },
    ]);
    expect(decidingCriteria(result, criteria, "REVIEW")).toEqual([
      { type: "exclusion", label: "IC9", text: "Survey", open: true },
    ]);
    expect(decidingCriteria(null, criteria, "EXCLUDE")).toEqual([]);
  });
});
