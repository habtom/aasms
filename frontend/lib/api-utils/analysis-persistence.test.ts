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
  updateSourceStatusAfterAnalysis,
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

  it("sets the status that goes with each outcome", async () => {
    expect(await updateSourceStatusAfterAnalysis("s1", "review", null)).toBe("NEEDS_REVIEW");
    expect(mockPrisma.source.update).toHaveBeenLastCalledWith({
      where: { id: "s1" },
      data: { status: "NEEDS_REVIEW" },
    });
    expect(await updateSourceStatusAfterAnalysis("s1", "include", "resp-1")).toBe(
      "ANALYZING_CLASSIFICATION",
    );
    expect(mockPrisma.source.update).toHaveBeenLastCalledWith({
      where: { id: "s1" },
      data: { status: "ANALYZING_CLASSIFICATION", classificationThreadId: "resp-1" },
    });
    expect(await updateSourceStatusAfterAnalysis("s1", "exclude", null)).toBe("EXCLUDED");
  });
});
