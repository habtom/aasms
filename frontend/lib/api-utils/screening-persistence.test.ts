import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  source: { update: vi.fn() },
  importBatch: { update: vi.fn() },
  analysisVote: { deleteMany: vi.fn(), createMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { Prisma } from "@prisma/client";
import { saveScreeningResult } from "./screening-persistence";

const source = { id: "s1", importBatchId: "batch-1" };
const criteria = [{ criterion: "IC1", decision: true }];

function result(isRelevant: boolean, needsReview = false) {
  return {
    is_relevant: isRelevant,
    needs_review: needsReview,
    confidence: 0.7,
    reasoning: "Because.",
    inclusion_criteria: criteria,
    exclusion_criteria: [],
  };
}

describe("saveScreeningResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.source.update.mockResolvedValue({ analysis: { id: "analysis-1" } });
  });

  it("keeps an included paper for full-text screening", async () => {
    await saveScreeningResult(source, result(true));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({
      status: "PENDING",
      screeningVerdict: "INCLUDE",
      finalDecision: null,
      needsPdf: true,
      decisionRationale: "Because.",
    });
    expect(data.analysis.upsert.update).toMatchObject({
      inclusionRecommendation: true,
      exclusionReasoning: "",
      inclusionCriteria: criteria,
    });
    expect(mockPrisma.importBatch.update).toHaveBeenCalledWith({
      where: { id: "batch-1" },
      data: { relevant: { increment: 1 } },
    });
  });

  it("excludes a paper the screening ruled out, without taking the final decision", async () => {
    await saveScreeningResult(source, result(false));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    // The verdict is kept apart; finalDecision is left to a person or the full-text steps
    expect(data).toMatchObject({
      status: "EXCLUDED",
      screeningVerdict: "EXCLUDE",
      finalDecision: null,
      needsPdf: false,
    });
    expect(data.analysis.upsert.update.exclusionReasoning).toBe("Because.");
    expect(mockPrisma.importBatch.update).toHaveBeenCalledWith({
      where: { id: "batch-1" },
      data: { irrelevant: { increment: 1 } },
    });
  });

  it("sends a paper without a decision to review, never to the excluded", async () => {
    await saveScreeningResult(source, result(false, true));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({
      status: "NEEDS_REVIEW",
      screeningVerdict: "REVIEW",
      finalDecision: null,
      needsPdf: false,
    });
    expect(data.decisionRationale).toMatch(/^Needs review: .*Because\.$/);
    expect(data.analysis.upsert.update).toMatchObject({
      inclusionRecommendation: false,
      exclusionReasoning: "",
    });
    // Counted as neither relevant nor irrelevant
    expect(mockPrisma.importBatch.update).not.toHaveBeenCalled();
  });

  it("leaves the batch alone for a source outside an import", async () => {
    await saveScreeningResult({ id: "s2", importBatchId: null }, result(true));

    expect(mockPrisma.importBatch.update).not.toHaveBeenCalled();
  });

  it("keeps each model's vote and the vote summary of the screening", async () => {
    const votes = [
      { provider: "claude", decision: true, confidence: 0.9, reasoning: "fits", error: null },
      { provider: "openai", decision: true, confidence: 0.8, reasoning: "fits too", error: null },
      { provider: "gemini", decision: false, confidence: 0, reasoning: "", error: "timeout" },
    ];
    const summary = { split_decisions: 0, unanimous_decisions: 0, failed_votes: 1 };

    await saveScreeningResult(source, {
      ...result(true),
      inclusion_criteria: [{ criterion: "IC1", decision: true, voting_details: { votes } }],
      voting_enabled: true,
      voting_summary: summary,
    });

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data.analysis.upsert.update).toMatchObject({
      votingEnabled: true,
      votingSummary: summary,
    });
    // Only the screening votes are replaced; votes of a full-text analysis stay
    expect(mockPrisma.analysisVote.deleteMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "SCREENING" },
    });
    const rows = mockPrisma.analysisVote.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({
      analysisId: "analysis-1",
      stage: "SCREENING",
      criterionType: "INCLUSION",
      criterionIndex: 0,
      criterionText: "IC1",
      provider: "gemini",
      error: "timeout",
    });
  });

  it("clears the vote summary for a single-model screening", async () => {
    await saveScreeningResult(source, result(true));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data.analysis.upsert.update.votingEnabled).toBe(false);
    expect(data.analysis.upsert.update.votingSummary).toBe(Prisma.DbNull);
    expect(mockPrisma.analysisVote.createMany).not.toHaveBeenCalled();
  });
});
