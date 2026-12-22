import { describe, expect, it } from "vitest";
import { citationMatrix, efficiency, leftOutWords, WorkIndex } from "./snowballing";

describe("WorkIndex", () => {
  const title = "Hierarchical Planning With Language Models";
  const index = new WorkIndex([
    { record: { title, doi: "10.1109/icra.1", year: 2024 }, item: "published" },
    { record: { title: "Editorial", doi: null, year: 2024 }, item: "editorial" },
  ]);

  it("knows a paper by its DOI, however it is written", () => {
    const record = { title: "Another spelling", doi: "https://doi.org/10.1109/ICRA.1", year: null };
    expect(index.find(record)).toBe("published");
  });

  it("takes a preprint and its published version for one paper", () => {
    const preprint = { title: `${title}.`, doi: "10.48550/arxiv.2301.00001", year: 2023 };
    expect(index.find(preprint)).toBe("published");
    expect(index.find({ title: title.toUpperCase(), doi: null, year: null })).toBe("published");
  });

  it("keeps two published papers of one title apart, and those many years apart", () => {
    expect(index.find({ title, doi: "10.1016/j.artint.2", year: 2025 })).toBeNull();
    expect(index.find({ title, doi: null, year: 2015 })).toBeNull();
  });

  it("does not trust a title that many papers have", () => {
    expect(index.find({ title: "Editorial", doi: null, year: 2024 })).toBeNull();
  });
});

describe("citationMatrix", () => {
  // The first papers of the matrix in Wohlin (2014, Table 1): the oldest is cited by the others
  const papers = [
    { id: "new", title: "New", year: 2005 },
    { id: "old", title: "Old", year: 1999 },
    { id: "mid", title: "Mid", year: 2003 },
    { id: "alone", title: "Alone", year: 2004 },
  ];
  const matrix = citationMatrix(papers, [
    ["new", "old"],
    ["mid", "old"],
    ["mid", "old"],
    ["new", "not-in-the-study"],
  ]);

  it("marks who cites whom, and who could not have", () => {
    expect(matrix.papers.map((p) => [p.label, p.id])).toEqual([
      ["P1", "old"],
      ["P2", "mid"],
      ["P3", "alone"],
      ["P4", "new"],
    ]);
    expect(matrix.cells).toEqual([
      ["", "-", "-", "-"],
      ["X", "", "-", "-"],
      ["", "", "", "-"],
      ["X", "", "", ""],
    ]);
    expect([matrix.citations, matrix.possible]).toEqual([2, 6]);
  });

  it("finds the groups of papers that do not refer to each other", () => {
    expect(matrix.groups).toEqual([["old", "mid", "new"], ["alone"]]);
  });
});

describe("efficiency", () => {
  it("is the share of included papers among those examined", () => {
    expect(efficiency(7, 25)).toBe(0.28);
    expect(efficiency(0, 0)).toBeNull();
  });
});

describe("leftOutWords", () => {
  it("explains a criterion and repeats what a person wrote", () => {
    expect(leftOutWords("seen")).toBe("Left out in an earlier round");
    expect(leftOutWords("a keynote")).toBe("a keynote");
  });
});
