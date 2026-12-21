import { describe, it, expect } from "vitest";
import { foundText } from "./search-check";

const paper = {
  id: "k1",
  title: "SayPlan",
  doi: null,
  year: null,
  note: null,
  source: null,
};

describe("foundText", () => {
  it("says how a known paper was found, or why not", () => {
    const source = {
      id: "s1",
      title: "SayPlan",
      status: "PENDING",
      screeningVerdict: "INCLUDE",
      standing: "open" as const,
      excludedBy: [],
    };
    expect(foundText({ ...paper, match: "doi", source })).toBe("Found by DOI");
    expect(foundText({ ...paper, match: "title start", source })).toBe(
      "Found by the start of its title",
    );
    expect(foundText({ ...paper, match: "ambiguous", candidates: 3 })).toBe(
      "Not decided: the title fits 3 papers",
    );
    expect(foundText({ ...paper, match: "none" })).toBe("Not found");
  });
});
