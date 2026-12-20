import { describe, it, expect } from "vitest";
import { DuplicateIndex, normalizeDoi, normalizeTitle } from "./import-duplicates";

describe("normalizeDoi", () => {
  it("strips addresses and prefixes and ignores case", () => {
    expect(normalizeDoi("https://doi.org/10.1145/ABC.1")).toBe("10.1145/abc.1");
    expect(normalizeDoi(" doi:10.1145/abc.1 ")).toBe("10.1145/abc.1");
  });

  it("treats empty values and stored 'nan' as no DOI", () => {
    expect(normalizeDoi("nan")).toBeNull();
    expect(normalizeDoi("")).toBeNull();
    expect(normalizeDoi(null)).toBeNull();
  });
});

describe("normalizeTitle", () => {
  it("ignores case, punctuation, spacing and accents", () => {
    expect(normalizeTitle("  LLM-Based Planning:  A Survey. ")).toBe("llm based planning a survey");
    expect(normalizeTitle("Évaluation")).toBe(normalizeTitle("evaluation"));
  });
});

describe("DuplicateIndex", () => {
  const paper = (doi: string | null, title: string, year: number | null = 2024) => ({
    doi,
    title,
    year,
  });

  it("matches by DOI whatever the title says", () => {
    const index = new DuplicateIndex([{ record: paper("10.1145/a1", "Old title"), item: "a" }]);

    expect(index.find(paper("https://doi.org/10.1145/A1", "New title"))).toBe("a");
  });

  it("does not treat records without a DOI as duplicates of each other", () => {
    // Before, both were stored with the DOI "nan" and the second was dropped
    const index = new DuplicateIndex([{ record: paper("nan", "First paper"), item: "a" }]);

    expect(index.find(paper("nan", "Second paper"))).toBeNull();
    expect(index.find(paper(null, "Second paper"))).toBeNull();
  });

  it("matches by title when a DOI is missing", () => {
    const index = new DuplicateIndex([{ record: paper("10.1145/a1", "A Study of X"), item: "a" }]);

    expect(index.find(paper(null, "a study of x."))).toBe("a");
  });

  it("keeps papers with the same title but different DOIs or years apart", () => {
    const index = new DuplicateIndex([
      { record: paper("10.1145/a1", "A Study of X", 2022), item: "a" },
    ]);

    expect(index.find(paper("10.1145/b2", "A Study of X", 2022))).toBeNull();
    expect(index.find(paper(null, "A Study of X", 2023))).toBeNull();
    expect(index.find(paper(null, "A Study of X", null))).toBe("a");
  });

  it("finds duplicates among records added during the same import", () => {
    const index = new DuplicateIndex<string>();
    index.add(paper(null, "Within the file"), "new-1");

    expect(index.find(paper(null, "Within the file"))).toBe("new-1");
  });

  it("never matches an empty title", () => {
    const index = new DuplicateIndex([{ record: paper(null, ""), item: "a" }]);

    expect(index.find(paper(null, ""))).toBeNull();
  });
});
