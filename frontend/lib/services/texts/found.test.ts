import { describe, expect, it } from "vitest";
import { inPieces, MARK_END as z, MARK_START as a, placeOf, whereFound } from "./found";

describe("what the search found, as the pages show it", () => {
  it("takes a passage apart into what was found and what stands between", () => {
    expect(inPieces(`a symbolic ${a}planner${z} with a ${a}language${z} ${a}model${z}.`)).toEqual([
      { text: "a symbolic ", found: false },
      { text: "planner", found: true },
      { text: " with a ", found: false },
      { text: "language", found: true },
      { text: " ", found: false },
      { text: "model", found: true },
      { text: ".", found: false },
    ]);
    expect(inPieces("nothing marked")).toEqual([{ text: "nothing marked", found: false }]);
    expect(inPieces(`${a}first${z} and last ${a}word${z}`)).toEqual([
      { text: "first", found: true },
      { text: " and last ", found: false },
      { text: "word", found: true },
    ]);
    // A mark that is never closed marks the rest, rather than losing it
    expect(inPieces(`cut ${a}off`)).toEqual([
      { text: "cut ", found: false },
      { text: "off", found: true },
    ]);
    expect(inPieces("")).toEqual([]);
  });

  it("says where a passage is from", () => {
    expect(placeOf({ from: "pdf", page: 7, text: "" })).toBe("p. 7");
    expect(placeOf({ from: "page", page: 2, text: "" })).toBe("part 2");
    expect(placeOf({ from: "abstract", page: null, text: "" })).toBe("abstract");
  });

  it("says in a few words where the words stand in a paper", () => {
    const paper = { id: "s", text: "pdf", pages: 3, inRecord: false } as const;
    expect(whereFound(paper)).toBe("On 3 pages of its PDF");
    expect(whereFound({ ...paper, pages: 1, inRecord: true })).toBe(
      "On 1 page of its PDF, and in its record",
    );
    expect(whereFound({ ...paper, text: "page", pages: 2 })).toBe("In 2 parts of its web page");
    expect(whereFound({ ...paper, text: "page", pages: 1 })).toBe("In 1 part of its web page");
    expect(whereFound({ ...paper, text: null, pages: 0, inRecord: true })).toMatch(
      /^In its record .*not in a stored text$/,
    );
    // A paper that is shown because it lacks a word has no place to name
    expect(whereFound({ ...paper, pages: 0 })).toBe("");
  });
});
