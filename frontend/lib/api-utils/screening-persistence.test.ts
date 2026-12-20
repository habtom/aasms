import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  source: { update: vi.fn() },
  importBatch: { update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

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
  });

  it("keeps an included paper for full-text screening", async () => {
    await saveScreeningResult(source, result(true));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({
      status: "PENDING",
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

  it("excludes a paper the screening ruled out", async () => {
    await saveScreeningResult(source, result(false));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({ status: "EXCLUDED", finalDecision: "EXCLUDE", needsPdf: false });
    expect(data.analysis.upsert.update.exclusionReasoning).toBe("Because.");
    expect(mockPrisma.importBatch.update).toHaveBeenCalledWith({
      where: { id: "batch-1" },
      data: { irrelevant: { increment: 1 } },
    });
  });

  it("sends a paper without a decision to review, never to the excluded", async () => {
    await saveScreeningResult(source, result(false, true));

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({ status: "NEEDS_REVIEW", finalDecision: null, needsPdf: false });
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
});
