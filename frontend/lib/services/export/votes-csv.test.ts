import { describe, it, expect } from "vitest";
import { votesCsv, VOTES_CSV_HEADER, type PaperVotes } from "./votes-csv";

const at = new Date("2026-12-20T10:00:00Z");

type Vote = NonNullable<PaperVotes["analysis"]>["votes"][number];

function vote(provider: string, overrides: Partial<Vote> = {}): Vote {
  return {
    stage: "SCREENING",
    criterionType: "INCLUSION",
    criterionIndex: 0,
    criterionText: "IC1: hybrid planning",
    provider,
    model: `${provider}-model`,
    decision: true,
    confidence: 0.9,
    reasoning: "fits",
    error: null,
    createdAt: at,
    ...overrides,
  };
}

function paper(votes: Vote[] | null, id = "s1"): PaperVotes {
  return {
    id,
    title: "A paper",
    doi: "10.1/x",
    publicationDate: new Date("2024-03-01T00:00:00Z"),
    status: "PENDING",
    finalDecision: null,
    importBatch: { fileName: "calibration_main.csv" },
    analysis: votes === null ? null : { votes },
  };
}

/** Parse the simple CSV written by toCsv (no line breaks inside cells here). */
function parse(csv: string): string[][] {
  return csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split("\r\n")
    .map((line) => line.slice(1, -1).split('","'));
}

describe("votesCsv", () => {
  it("writes one row per vote with the paper repeated", () => {
    const rows = parse(votesCsv([paper([vote("claude"), vote("openai", { decision: false })])]));

    expect(rows[0]).toEqual(VOTES_CSV_HEADER);
    expect(rows).toHaveLength(3);
    const byColumn = (row: string[]) =>
      Object.fromEntries(VOTES_CSV_HEADER.map((name, i) => [name, row[i]]));
    expect(byColumn(rows[1])).toMatchObject({
      source_id: "s1",
      year: "2024",
      import_file: "calibration_main.csv",
      stage: "SCREENING",
      criterion_type: "INCLUSION",
      criterion_number: "1",
      provider: "claude",
      model: "claude-model",
      vote: "yes",
      confidence: "0.9",
      voted_at: "2026-12-20T10:00:00.000Z",
    });
    expect(byColumn(rows[2]).vote).toBe("no");
  });

  it("marks a failed vote and leaves its confidence empty", () => {
    const rows = parse(
      votesCsv([paper([vote("gemini", { decision: false, confidence: 0, error: "timeout" })])]),
    );
    const voteColumn = VOTES_CSV_HEADER.indexOf("vote");

    expect(rows[1][voteColumn]).toBe("failed");
    expect(rows[1][voteColumn + 1]).toBe("");
    expect(rows[1][voteColumn + 2]).toBe("timeout");
  });

  it("lists a paper without votes once, with empty vote columns", () => {
    const rows = parse(votesCsv([paper(null, "s1"), paper([], "s2")]));

    expect(rows).toHaveLength(3);
    expect(rows[1][0]).toBe("s1");
    expect(rows[1]).toHaveLength(VOTES_CSV_HEADER.length);
    expect(rows[1].slice(7).every((cell) => cell === "")).toBe(true);
    expect(rows[2][0]).toBe("s2");
  });
});
