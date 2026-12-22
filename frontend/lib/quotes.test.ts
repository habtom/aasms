import { describe, it, expect } from "vitest";
import { findQuote, markQuotes } from "./quotes";

const ABSTRACT =
  "Large language models (LLMs) cannot reliably solve long\u2010horizon planning problems. " +
  "By contrast, classical planners can use efficient search. We na\u00efvely combine both.";

const cut = (quote: string) =>
  findQuote(quote, ABSTRACT).map((r) => ABSTRACT.slice(r.start, r.end));

describe("findQuote", () => {
  it("finds a quote whatever its case, punctuation and dashes", () => {
    expect(cut("llms cannot reliably solve long-horizon planning problems.")).toEqual([
      "LLMs) cannot reliably solve long\u2010horizon planning problems",
    ]);
    expect(cut("\u201cWe naively combine both\u201d")).toEqual(["We na\u00efvely combine both"]);
  });

  it("finds the parts around an ellipsis one by one", () => {
    expect(cut("cannot reliably solve ... efficient search")).toEqual([
      "cannot reliably solve",
      "efficient search",
    ]);
  });

  it("finds nothing for other words, for no quote and for parts of words", () => {
    expect(cut("tested in a factory")).toEqual([]);
    expect(cut("")).toEqual([]);
    expect(cut("arge language")).toEqual([]);
  });
});

describe("markQuotes", () => {
  it("cuts the text into stretches with the criteria they stand for", () => {
    const text = "one two three four five";
    expect(
      markQuotes(text, [
        { quote: "two three", label: "I1" },
        { quote: "three four", label: "E1" },
        { quote: "Two, three", label: "I1" },
        { quote: "not there", label: "I2" },
      ]),
    ).toEqual([
      { text: "one ", labels: [] },
      { text: "two ", labels: ["I1"] },
      { text: "three", labels: ["I1", "E1"] },
      { text: " four", labels: ["E1"] },
      { text: " five", labels: [] },
    ]);
  });

  it("leaves a text without quotes in one piece", () => {
    expect(markQuotes("plain", [])).toEqual([{ text: "plain", labels: [] }]);
    expect(markQuotes("", [])).toEqual([]);
  });
});
