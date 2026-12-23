import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  analysisVote: { updateMany: vi.fn(), createMany: vi.fn() },
  source: { update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import {
  inclusionOutcome,
  normalizeInclusionResult,
  persistVotingData,
  resultForBrowser,
  withoutReplies,
} from "./analysis-persistence";

const criteria = [
  {
    criterion: "IC1",
    votingDetails: {
      votes: [
        {
          provider: "claude",
          model: "claude-haiku-4-5-20251001",
          decision: true,
          confidence: 0.9,
          reasoning: "fits",
        },
      ],
    },
  },
];

describe("persistVotingData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("supersedes only the votes of the full-text stage by default", async () => {
    await persistVotingData("analysis-1", criteria, []);

    expect(mockPrisma.analysisVote.updateMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "FULL_TEXT", superseded: false },
      data: { superseded: true },
    });
    expect(mockPrisma.analysisVote.createMany.mock.calls[0][0].data[0]).toMatchObject({
      stage: "FULL_TEXT",
      provider: "claude",
      criterionType: "INCLUSION",
    });
  });

  it("supersedes only the votes of the stage it is given", async () => {
    await persistVotingData("analysis-1", [], criteria, "SCREENING");

    expect(mockPrisma.analysisVote.updateMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "SCREENING", superseded: false },
      data: { superseded: true },
    });
    expect(mockPrisma.analysisVote.createMany.mock.calls[0][0].data[0]).toMatchObject({
      stage: "SCREENING",
      criterionType: "EXCLUSION",
    });
  });

  it("keeps unclear votes, failed votes and the quotes, in either spelling", async () => {
    const votes = [
      { provider: "a", decision: null, confidence: 0.4, quote: "", quote_found: null },
      { provider: "b", decision: false, confidence: 0, error: "timeout" },
      { provider: "c", decision: true, confidence: 0.9, quote: "a planner", quote_found: true },
      { provider: "d", decision: true, confidence: 0.9, quote: "a robot", quoteFound: false },
    ];
    await persistVotingData("analysis-1", [{ criterion: "IC1", voting_details: { votes } }], []);

    const rows = mockPrisma.analysisVote.createMany.mock.calls[0][0].data;
    expect(rows.map((r: { decision: boolean | null }) => r.decision)).toEqual([
      null,
      // A failed vote decides nothing
      null,
      true,
      true,
    ]);
    expect(rows.map((r: { quote: string | null }) => r.quote)).toEqual([
      null,
      null,
      "a planner",
      "a robot",
    ]);
    expect(rows.map((r: { quoteFound: boolean | null }) => r.quoteFound)).toEqual([
      null,
      null,
      true,
      false,
    ]);
  });

  it("keeps the model of each vote", async () => {
    const withoutModel = [{ criterion: "IC1", votingDetails: { votes: [{ provider: "gemini" }] } }];

    await persistVotingData("analysis-1", [...criteria, ...withoutModel], []);

    const rows = mockPrisma.analysisVote.createMany.mock.calls[0][0].data;
    expect(rows.map((row: { model: string | null }) => row.model)).toEqual([
      "claude-haiku-4-5-20251001",
      null,
    ]);
  });

  it("keeps the reply of each vote as it came, and the version that wrote it", async () => {
    const votes = [
      {
        provider: "openai",
        model: "gpt-6.1-terra",
        served: "gpt-6.1-terra-2026-11-20",
        decision: true,
        confidence: 0.8,
        reply: '{"quote": "a planner", "answer": "yes", "explanation": "fits", "confidence": 0.8}',
      },
      // Cut off: no vote could be read, but what the model wrote is kept
      { provider: "gemini", decision: null, confidence: 0, error: "cut off", reply: '{"quo' },
      // No reply at all, and a version the provider did not name
      { provider: "claude", decision: null, confidence: 0, error: "timeout", reply: null },
    ];
    await persistVotingData("analysis-1", [{ criterion: "IC1", voting_details: { votes } }], []);

    const rows = mockPrisma.analysisVote.createMany.mock.calls[0][0].data;
    expect(rows.map((r: { reply: string | null }) => r.reply)).toEqual([
      '{"quote": "a planner", "answer": "yes", "explanation": "fits", "confidence": 0.8}',
      '{"quo',
      null,
    ]);
    expect(rows.map((r: { served: string | null }) => r.served)).toEqual([
      "gpt-6.1-terra-2026-11-20",
      null,
      null,
    ]);
  });
});

describe("the copy of the votes that stays with the analysis", () => {
  const vote = { provider: "a", decision: true, served: "a-1", reply: '{"answer": "yes"}' };

  it("has no replies, in either spelling, and nothing else is lost", () => {
    const criteria = [
      { criterion: "IC1", voting_details: { votes: [vote, vote], vote_count: 2 } },
      { criterion: "IC2", votingDetails: { votes: [vote], voteCount: 1 } },
      // One model alone: no votes, and nothing to take out
      { criterion: "IC3", reasoning: "fits", quote: "a planner" },
    ];
    const kept = { provider: "a", decision: true, served: "a-1" };
    expect(withoutReplies(criteria)).toEqual([
      { criterion: "IC1", voting_details: { votes: [kept, kept], vote_count: 2 } },
      { criterion: "IC2", votingDetails: { votes: [kept], voteCount: 1 } },
      { criterion: "IC3", reasoning: "fits", quote: "a planner" },
    ]);
    // What came from the service is not changed: its replies are still to be stored
    expect(criteria[0].voting_details?.votes[0].reply).toBe('{"answer": "yes"}');
    expect(withoutReplies(undefined)).toEqual([]);
  });

  it("goes to the browser without them while a run goes on", () => {
    const result = {
      is_relevant: true,
      confidence: 0.9,
      inclusion_criteria: [{ criterion: "IC1", voting_details: { votes: [vote] } }],
      exclusion_criteria: [],
    };
    const sent = resultForBrowser(result);
    expect(JSON.stringify(sent)).not.toContain("reply");
    expect(sent).toMatchObject({ is_relevant: true, confidence: 0.9, exclusion_criteria: [] });
  });
});

describe("the outcome of a full-text inclusion analysis", () => {
  const tied = {
    criterion: "IC1",
    decision: false,
    undecided: true,
    votingDetails: {
      votes: [
        { provider: "claude", decision: true },
        { provider: "openai", decision: false },
      ],
    },
  };

  beforeEach(() => vi.clearAllMocks());

  it("keeps which criteria the votes left undecided", () => {
    const normalized = normalizeInclusionResult({
      recommendation: "exclude",
      needsReview: true,
      inclusionCriteria: [tied, { criterion: "IC2", decision: true }],
    });
    expect(normalized.needsReview).toBe(true);
    expect(normalized.inclusionCriteria.map((c: { undecided: boolean }) => c.undecided)).toEqual([
      true,
      false,
    ]);
  });

  it("sends a paper to review when an undecided criterion settles it", () => {
    const result = { recommendation: "exclude", needsReview: true, inclusionCriteria: [tied] };
    expect(inclusionOutcome(result, normalizeInclusionResult(result))).toBe("review");
    // A reply without needs_review is read from its criteria
    const older = { recommendation: "exclude", inclusion_criteria: [tied] };
    expect(inclusionOutcome(older, normalizeInclusionResult(older))).toBe("review");
  });

  it("excludes a paper that a decided criterion rules out, whatever is undecided", () => {
    const result = {
      recommendation: "exclude",
      inclusionCriteria: [tied, { criterion: "IC2", decision: false }],
    };
    expect(inclusionOutcome(result, normalizeInclusionResult(result))).toBe("exclude");
    const kept = {
      recommendation: "include",
      inclusionCriteria: [{ criterion: "IC1", decision: true }],
    };
    expect(inclusionOutcome(kept, normalizeInclusionResult(kept))).toBe("include");
  });
});
