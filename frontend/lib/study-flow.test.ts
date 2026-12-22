import { describe, expect, it } from "vitest";
import { flowColumn, stepOf, type FlowPaper } from "./study-flow";

let next = 0;
const paper = (fields: Partial<FlowPaper>): FlowPaper => ({
  id: String(next++),
  status: "PENDING",
  finalDecision: null,
  needsPdf: false,
  hasPdf: false,
  storagePath: null,
  screeningVerdict: null,
  fullTextVerdict: null,
  person: null,
  ...fields,
});
const person = (fromStatus: string, stage: string | null = null) => ({
  fromStatus,
  toStatus: "EXCLUDED",
  stage,
});

describe("stepOf", () => {
  it("knows how far a paper has come", () => {
    expect(stepOf(paper({}))).toBe("waiting");
    expect(stepOf(paper({ status: "ANALYZING_INCLUSION" }))).toBe("waiting");
    expect(stepOf(paper({ status: "NEEDS_REVIEW", screeningVerdict: "NEEDS_REVIEW" }))).toBe(
      "waiting",
    );
    expect(stepOf(paper({ needsPdf: true, screeningVerdict: "INCLUDED" }))).toBe("textMissing");
    const read = { hasPdf: true, storagePath: "a.pdf", screeningVerdict: "INCLUDED" };
    expect(stepOf(paper(read))).toBe("textOpen");
    expect(
      stepOf(paper({ ...read, status: "NEEDS_REVIEW", fullTextVerdict: "NEEDS_REVIEW" })),
    ).toBe("textOpen");
    expect(stepOf(paper({ status: "CLASSIFIED" }))).toBe("included");
  });

  it("tells an exclusion on the full text from one on title and abstract", () => {
    const out = { status: "EXCLUDED" };
    expect(stepOf(paper({ ...out, screeningVerdict: "EXCLUDED" }))).toBe("outOnAbstract");
    expect(stepOf(paper({ ...out, fullTextVerdict: "EXCLUDED" }))).toBe("outOnText");
    // What the person read counts, wherever the paper stood
    expect(stepOf(paper({ ...out, person: person("PENDING", "FULL_TEXT") }))).toBe("outOnText");
    expect(stepOf(paper({ ...out, person: person("INCLUDED", "ABSTRACT") }))).toBe("outOnAbstract");
    // Decisions from before this was kept
    expect(stepOf(paper({ ...out, person: person("INCLUDED") }))).toBe("outOnText");
    expect(stepOf(paper({ ...out, person: person("PENDING") }))).toBe("outOnAbstract");
  });
});

describe("flowColumn", () => {
  it("adds up from the first box to the last", () => {
    const papers = [
      paper({}),
      paper({ status: "EXCLUDED", screeningVerdict: "EXCLUDED" }),
      paper({ status: "EXCLUDED", person: person("PENDING", "ABSTRACT") }),
      paper({ needsPdf: true, screeningVerdict: "INCLUDED" }),
      paper({ status: "EXCLUDED", fullTextVerdict: "EXCLUDED" }),
      paper({ status: "INCLUDED" }),
      paper({ status: "CLASSIFIED" }),
    ];
    const column = flowColumn(
      papers,
      { identified: [{ label: "Scopus", records: 9 }], open: 0, duplicates: 2, removed: 0 },
      () => [],
    );
    expect(column).toMatchObject({
      screened: 6,
      waiting: 1,
      outOnAbstract: { papers: 2, byTool: 1, byPerson: 1 },
      sought: 4,
      textMissing: 1,
      assessed: 3,
      textOpen: 0,
      outOnText: { papers: 1, byTool: 1 },
      included: 2,
    });
    expect(column.screened + column.waiting).toBe(9 - column.duplicates);
    expect(column.sought).toBe(column.textMissing + column.textOpen + column.assessed);
    expect(column.assessed).toBe(column.outOnText.papers + column.included);
  });
});
