import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  source: { findUnique: vi.fn(), update: vi.fn() },
  importBatch: { update: vi.fn() },
  analysisVote: { updateMany: vi.fn(), createMany: vi.fn() },
  screeningRunResult: { upsert: vi.fn() },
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
    mockPrisma.source.findUnique.mockResolvedValue({
      screeningVerdict: null,
      hasPdf: false,
      _count: { personDecisions: 0 },
    });
  });

  it("keeps each run's own verdict on the paper, with the votes and without the reasoning", async () => {
    const votes = [
      { provider: "claude", model: "c", decision: true, reasoning: "long" },
      { provider: "openai", model: "o", decision: null, reasoning: "long" },
    ];
    await saveScreeningResult(
      source,
      {
        ...result(false, true),
        inclusion_criteria: [{ criterion: "IC1", undecided: true, voting_details: { votes } }],
      },
      "run-1",
    );
    expect(mockPrisma.screeningRunResult.upsert.mock.calls[0][0]).toMatchObject({
      where: { runId_sourceId: { runId: "run-1", sourceId: "s1" } },
      create: {
        verdict: "REVIEW",
        result: {
          inclusion: [
            {
              met: null,
              votes: [
                { provider: "claude", model: "c", decision: true },
                { provider: "openai", model: "o", decision: null, unclear: true },
              ],
            },
          ],
          exclusion: [],
        },
      },
    });
  });

  it("leaves a person's decision alone when the paper is screened again", async () => {
    mockPrisma.source.findUnique.mockResolvedValue({
      screeningVerdict: "INCLUDE",
      hasPdf: false,
      _count: { personDecisions: 1 },
    });
    await saveScreeningResult(source, result(false), "run-2");

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data.screeningVerdict).toBe("EXCLUDE");
    for (const field of ["status", "finalDecision", "decisionRationale", "needsPdf"]) {
      expect(data).not.toHaveProperty(field);
    }
    expect(data.analysis.upsert.update.inclusionRecommendation).toBe(false);
  });

  it("counts a paper once in its import however often it is screened", async () => {
    const screenedAs = (screeningVerdict: string) =>
      mockPrisma.source.findUnique.mockResolvedValue({
        screeningVerdict,
        hasPdf: false,
        _count: { personDecisions: 0 },
      });
    screenedAs("INCLUDE");
    await saveScreeningResult(source, result(true), "run-2");
    expect(mockPrisma.importBatch.update).not.toHaveBeenCalled();
    screenedAs("EXCLUDE");
    await saveScreeningResult(source, result(true), "run-3");
    expect(mockPrisma.importBatch.update.mock.calls[0][0].data).toEqual({
      relevant: { increment: 1 },
      irrelevant: { increment: -1 },
    });
  });

  it("asks for no PDF when the paper has one", async () => {
    mockPrisma.source.findUnique.mockResolvedValue({
      screeningVerdict: null,
      hasPdf: true,
      _count: { personDecisions: 0 },
    });
    await saveScreeningResult(source, result(true));
    expect(mockPrisma.source.update.mock.calls[0][0].data.needsPdf).toBe(false);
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
      data: { relevant: { increment: 1 }, irrelevant: { increment: 0 } },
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
      data: { relevant: { increment: 0 }, irrelevant: { increment: 1 } },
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
    // Only earlier screening votes are superseded; votes of a full-text analysis stay
    expect(mockPrisma.analysisVote.updateMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "SCREENING", superseded: false },
      data: { superseded: true },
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

  it("stores each model's reply once: with its vote, not with the paper's analysis", async () => {
    const votes = [
      { provider: "claude", served: "claude-x-1", decision: true, reply: '{"answer": "yes"}' },
      { provider: "gemini", decision: null, error: "cut off", reply: '{"quo' },
    ];
    await saveScreeningResult(
      source,
      {
        ...result(true),
        inclusion_criteria: [{ criterion: "IC1", decision: true, voting_details: { votes } }],
      },
      "run-1",
    );

    const rows = mockPrisma.analysisVote.createMany.mock.calls[0][0].data;
    expect(rows.map((r: { reply: string }) => r.reply)).toEqual(['{"answer": "yes"}', '{"quo']);
    expect(rows.map((r: { served: string }) => r.served)).toEqual(["claude-x-1", null]);
    const { analysis } = mockPrisma.source.update.mock.calls[0][0].data;
    for (const kept of [analysis.upsert.update, analysis.upsert.create]) {
      expect(JSON.stringify(kept.inclusionCriteria)).not.toContain("reply");
      // The version that answered is small, and the paper's page shows it
      expect(kept.inclusionCriteria[0].voting_details.votes[0].served).toBe("claude-x-1");
    }
  });

  it("clears the vote summary for a single-model screening", async () => {
    await saveScreeningResult(source, result(true));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data.analysis.upsert.update.votingEnabled).toBe(false);
    expect(data.analysis.upsert.update.votingSummary).toBe(Prisma.DbNull);
    expect(mockPrisma.analysisVote.createMany).not.toHaveBeenCalled();
  });
});
