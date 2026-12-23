import { describe, expect, it } from "vitest";
import { inWords, MAX_QUERY_CHARS, MAX_TERMS, parseQuery, QueryError, type Clause } from "./query";

/** A query in short: one line per condition, "kind:asked" for each alternative. */
const short = (clauses: Clause[]) =>
  clauses.map(
    (clause) =>
      (clause.not ? "NOT " : "") + clause.any.map((t) => `${t.kind}:${t.asked}`).join(" | "),
  );

describe("the search as it is typed", () => {
  it("takes every word as a condition of its own", () => {
    expect(short(parseQuery("hybrid  planning\tPDDL"))).toEqual([
      "word:hybrid",
      "word:planning",
      "word:PDDL",
    ]);
    expect(parseQuery("")).toEqual([]);
    expect(parseQuery("   ")).toEqual([]);
  });

  it("keeps what stands in quotation marks together, whichever marks they are", () => {
    expect(short(parseQuery('"task and motion planning" robots'))).toEqual([
      "phrase:task and motion planning",
      "word:robots",
    ]);
    expect(short(parseQuery("\u201chybrid planner\u201d \u00abrobot arm\u00bb"))).toEqual([
      "phrase:hybrid planner",
      "phrase:robot arm",
    ]);
    // A mark that is never closed ends with the query; an empty pair says nothing
    expect(short(parseQuery('agents "long horizon'))).toEqual([
      "word:agents",
      "phrase:long horizon",
    ]);
    expect(short(parseQuery('"" agents " "'))).toEqual(["word:agents"]);
    expect(short(parseQuery('planner"exact words"'))).toEqual([
      "word:planner",
      "phrase:exact words",
    ]);
  });

  it("joins alternatives with OR, in capitals only", () => {
    expect(short(parseQuery('planner OR scheduler OR "task network" robots'))).toEqual([
      "word:planner | word:scheduler | phrase:task network",
      "word:robots",
    ]);
    expect(short(parseQuery("planner or scheduler"))).toEqual([
      "word:planner",
      "word:or",
      "word:scheduler",
    ]);
    // An OR with nothing before it, or nothing after it, joins nothing
    expect(short(parseQuery("OR planner OR"))).toEqual(["word:planner"]);
    expect(short(parseQuery("planner AND scheduler"))).toEqual(["word:planner", "word:scheduler"]);
  });

  it("leaves out what follows a minus", () => {
    expect(short(parseQuery('planner -survey -"related work"'))).toEqual([
      "word:planner",
      "NOT word:survey",
      "NOT phrase:related work",
    ]);
    // A minus that stands alone, or inside a word, excludes nothing
    expect(short(parseQuery("planner - survey"))).toEqual(["word:planner", "word:survey"]);
    expect(short(parseQuery("\u2212survey"))).toEqual(["NOT word:survey"]);
    // What is excluded is no alternative
    expect(short(parseQuery("planner OR -survey"))).toEqual(["word:planner", "NOT word:survey"]);
    expect(short(parseQuery("-survey OR planner"))).toEqual(["NOT word:survey", "word:planner"]);
  });

  it("reads a star as every ending of a word", () => {
    expect(short(parseQuery("Hierarch* -plan*"))).toEqual(["prefix:hierarch", "NOT prefix:plan"]);
    // One letter is no beginning of a word, and a star elsewhere is no star
    expect(short(parseQuery("a* *plan pl*n"))).toEqual(["word:a", "word:plan", "word:pl n"]);
  });

  it("asks for the halves of a word with a hyphen next to each other", () => {
    expect(short(parseQuery("long-horizon state\u2010of\u2013the-art"))).toEqual([
      "word:long horizon",
      "word:state of the art",
    ]);
    expect(short(parseQuery('"long-horizon task"'))).toEqual(["phrase:long horizon task"]);
    // Before a digit the hyphen stays: the texts are read that way too
    expect(short(parseQuery("GPT-4 -GPT-3"))).toEqual(["word:GPT-4", "NOT word:GPT-3"]);
  });

  it("does not read brackets, and ignores signs that stand alone", () => {
    expect(short(parseQuery("(planner OR scheduler) [robots], & + agents;"))).toEqual([
      "word:planner | word:scheduler",
      "word:robots",
      "word:agents",
    ]);
  });

  it("spells out ligatures and wide letters as the texts are spelled", () => {
    expect(short(parseQuery("e\ufb03cient \uff30\uff24\uff24\uff2c"))).toEqual([
      "word:efficient",
      "word:PDDL",
    ]);
  });

  it("refuses a query that is too long, in words for a person", () => {
    expect(() => parseQuery("x".repeat(MAX_QUERY_CHARS + 1))).toThrow(QueryError);
    const many = Array.from({ length: MAX_TERMS + 1 }, (_, n) => `w${n}`).join(" ");
    expect(() => parseQuery(many)).toThrow(`more than ${MAX_TERMS} words`);
    expect(parseQuery(many.replace(/ w\d+$/, ""))).toHaveLength(MAX_TERMS);
    expect(new QueryError("x").status).toBe(400);
  });

  it("says a term as it was typed", () => {
    const [word, phrase, prefix] = parseQuery('long-horizon "Task Networks" plan*').map(
      (clause) => clause.any[0],
    );
    expect([word, phrase, prefix].map(inWords)).toEqual([
      "long-horizon",
      '"Task Networks"',
      "plan*",
    ]);
  });
});
