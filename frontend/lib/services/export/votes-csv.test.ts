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
    screeningVerdict: "INCLUDE",
    personDecisions: [],
    auditDraw: null,
    auditDecision: null,
    auditDecidedAt: null,
    auditNote: null,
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
  it("writes unclear and failed votes apart, with the quote and whether it was found", () => {
    const rows = parse(
      votesCsv([
        paper([
          vote("claude", { quote: "a hybrid planner", quoteFound: true }),
          vote("openai", { decision: null, quote: null, quoteFound: null }),
          vote("gemini", { decision: null, error: "503", quote: "x", quoteFound: false }),
        ]),
      ]),
    );
    const column = (name: string) => rows.slice(1).map((r) => r[VOTES_CSV_HEADER.indexOf(name)]);
    expect(column("vote")).toEqual(["yes", "unclear", "failed"]);
    expect(column("quote")).toEqual(["a hybrid planner", "", "x"]);
    expect(column("quote_found")).toEqual(["yes", "", "no"]);
  });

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
    const firstVoteColumn = VOTES_CSV_HEADER.indexOf("stage");
    expect(rows[1].slice(firstVoteColumn).every((cell) => cell === "")).toBe(true);
    expect(rows[2][0]).toBe("s2");
  });

  it("keeps the screening verdict apart from what a person decided", () => {
    const decided = {
      ...paper([vote("claude", { decision: false })]),
      status: "PENDING",
      screeningVerdict: "EXCLUDE",
      personDecisions: [{ toStatus: "PENDING", createdAt: new Date("2026-12-21T09:30:00Z") }],
    };
    const rows = parse(votesCsv([decided]));
    const column = (name: string) => rows[1][VOTES_CSV_HEADER.indexOf(name)];

    expect(column("screening_verdict")).toBe("EXCLUDE");
    expect(column("person_decision")).toBe("PENDING");
    expect(column("person_decided_at")).toBe("2026-12-21T09:30:00.000Z");
  });

  it("gives each vote's reply as the model wrote it, and the version that answered", () => {
    const reply = '{"quote": "a planner", "answer": "yes"}';
    const rows = parse(
      votesCsv([
        paper([
          vote("openai", { served: "gpt-6.1-terra-2026-11-20", reply: "yes, it fits" }),
          vote("claude"),
        ]),
      ]),
    );
    const [answeredBy, replyColumn] = ["answered_by", "reply"].map((c) => rows[0].indexOf(c));
    expect([answeredBy, replyColumn]).toEqual([rows[0].length - 2, rows[0].length - 1]);
    expect([rows[1][answeredBy], rows[1][replyColumn]]).toEqual([
      "gpt-6.1-terra-2026-11-20",
      "yes, it fits",
    ]);
    // A vote from before replies were kept
    expect([rows[2][answeredBy], rows[2][replyColumn]]).toEqual(["", ""]);
    // Quotes inside a reply stay one cell
    expect(votesCsv([paper([vote("openai", { reply })])])).toContain(
      '"{""quote"": ""a planner"", ""answer"": ""yes""}"',
    );
  });

  it("names the run that cast each vote", () => {
    const rows = parse(
      votesCsv([paper([vote("claude", { runId: "run-7" }), vote("openai", { runId: null })])]),
    );
    const runColumn = VOTES_CSV_HEADER.indexOf("run_id");
    // New columns go to the end, so the earlier ones keep their place
    expect(VOTES_CSV_HEADER.slice(-4)).toEqual(["run_id", "superseded", "answered_by", "reply"]);
    expect(rows[1][runColumn]).toBe("run-7");
    expect(rows[2][runColumn]).toBe("");
  });

  it("records the check of the screening's exclusions", () => {
    const checked = {
      ...paper([vote("claude", { decision: false })]),
      status: "PENDING",
      screeningVerdict: "EXCLUDE",
      auditDraw: { kind: "SAMPLE" },
      auditDecision: "INCLUDE",
      auditDecidedAt: new Date("2026-12-22T10:00:00Z"),
      auditNote: "Meets IC2",
      auditDecidedBy: "0000-0000-0000-0002",
    };
    const unchecked = paper([vote("claude")], "s2");
    const rows = parse(votesCsv([checked, unchecked]));
    const column = (row: number, name: string) => rows[row][VOTES_CSV_HEADER.indexOf(name)];

    expect(column(1, "audit_draw")).toBe("SAMPLE");
    expect(column(1, "audit_decision")).toBe("INCLUDE");
    expect(column(1, "audit_decided_at")).toBe("2026-12-22T10:00:00.000Z");
    expect(column(1, "audit_note")).toBe("Meets IC2");
    expect(column(1, "audit_decided_by")).toBe("0000-0000-0000-0002");
    expect(column(2, "audit_draw")).toBe("");
    // The vote columns still line up behind the new ones
    expect(column(1, "provider")).toBe("claude");
  });
});
