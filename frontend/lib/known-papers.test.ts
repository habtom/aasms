import { describe, it, expect } from "vitest";
import {
  findKnownPaperColumns,
  matchKnownPapers,
  parseKnownPapers,
  standing,
  summarizeSearchCheck,
  type KnownPaperColumns,
} from "./known-papers";

describe("reading the known papers", () => {
  it("finds the columns by their header", () => {
    expect(findKnownPaperColumns(["Title", "DOI", "Year", "Source"])).toEqual({
      title: 0,
      doi: 1,
      year: 2,
      note: 3,
    });
    expect(findKnownPaperColumns(["doi"])).toEqual({ title: -1, doi: 0, year: -1, note: -1 });
    expect(findKnownPaperColumns(["Authors", "Venue"])).toHaveProperty("error");
  });

  it("keeps rows with a title or a DOI, once each", () => {
    const columns = findKnownPaperColumns(["Title", "DOI", "Year", "Note"]) as KnownPaperColumns;
    const { papers, skipped, repeated } = parseKnownPapers(
      [
        ["SayPlan:  Grounding LLMs", "https://doi.org/10.1000/ABC", "2023", "seed"],
        ["", "10.1000/xyz", "n.d.", ""],
        ["Another copy", "10.1000/abc", "", ""],
        ["", "", "2020", "no title or DOI"],
        ["", "", "", ""],
        ["A title only", "", "", ""],
        ["a title ONLY.", "", "", ""],
      ],
      columns,
    );
    expect(papers).toEqual([
      { title: "SayPlan: Grounding LLMs", doi: "10.1000/abc", year: 2023, note: "seed" },
      { title: "", doi: "10.1000/xyz", year: null, note: null },
      { title: "A title only", doi: null, year: null, note: null },
    ]);
    expect(skipped).toEqual([5]);
    expect(repeated).toBe(2);
  });
});

describe("matchKnownPapers", () => {
  const papers = [
    { id: "s1", doi: "10.1000/abc", title: "SayPlan: Grounding Large Language Models" },
    { id: "s2", doi: null, title: "Hierarchical Planning for Long-Horizon Manipulation Tasks" },
    { id: "s3", doi: null, title: "A Survey" },
    { id: "s4", doi: null, title: "A survey." },
    {
      id: "s5",
      doi: null,
      title: "Task and Motion Planning with Large Language Models: A Benchmark and a Method",
    },
  ];

  it("finds papers by DOI, then by title, then by the start of the title", () => {
    const matches = matchKnownPapers(
      [
        { id: "k1", doi: "https://doi.org/10.1000/ABC", title: "Something else" },
        { id: "k2", doi: null, title: "Hierarchical planning for long-horizon manipulation tasks" },
        { id: "k3", doi: null, title: "Task and Motion Planning with Large Language Models" },
        { id: "k4", doi: null, title: "A survey" },
        { id: "k5", doi: "10.9999/none", title: "Not in the study at all" },
        { id: "k6", doi: null, title: "Task and Motion" },
      ],
      papers,
    );
    expect(Object.fromEntries(matches)).toEqual({
      k1: { how: "doi", sourceId: "s1" },
      k2: { how: "title", sourceId: "s2" },
      k3: { how: "title start", sourceId: "s5" },
      k4: { how: "ambiguous", candidates: 2 },
      k5: { how: "none" },
      // Too short to match by its start
      k6: { how: "none" },
    });
  });
});

describe("the summary of the search check", () => {
  it("measures the search and the screening of the found papers", () => {
    const summary = summarizeSearchCheck(
      [
        { how: "doi", sourceId: "a" },
        { how: "title", sourceId: "b" },
        { how: "title", sourceId: "c" },
        { how: "none" },
        { how: "ambiguous", candidates: 2 },
      ],
      [
        { screeningVerdict: "INCLUDE", status: "CLASSIFIED", finalDecision: "INCLUDE" },
        { screeningVerdict: "REVIEW", status: "NEEDS_REVIEW", finalDecision: null },
        { screeningVerdict: "EXCLUDE", status: "EXCLUDED", finalDecision: null },
      ],
    );
    expect(summary).toMatchObject({
      known: 5,
      found: 3,
      missed: 1,
      ambiguous: 1,
      screening: { kept: 1, review: 1, excluded: 1, notScreened: 0 },
      now: { included: 1, excluded: 1, open: 1 },
    });
    expect(summary.foundRate?.value).toBeCloseTo(0.6);
    expect(summary.passedOnRate?.value).toBeCloseTo(2 / 3);
  });

  it("reads where a paper stands", () => {
    expect(standing({ screeningVerdict: "INCLUDE", status: "PENDING", finalDecision: null })).toBe(
      "open",
    );
    expect(
      standing({ screeningVerdict: "EXCLUDE", status: "PENDING", finalDecision: "EXCLUDE" }),
    ).toBe("excluded");
    expect(
      standing({ screeningVerdict: null, status: "ANALYZING_CLASSIFICATION", finalDecision: null }),
    ).toBe("included");
  });
});
