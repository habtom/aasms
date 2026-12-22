import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findUnique: vi.fn(), update: vi.fn() },
  importBatch: { update: vi.fn() },
  analysisVote: { updateMany: vi.fn(), createMany: vi.fn() },
  screeningRunResult: { upsert: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
const mockRunRecord = vi.hoisted(() => ({
  currentSetup: vi.fn(async () => ({
    frontend: { commit: "abc1234", committedAt: null, localChanges: false },
    config: null,
  })),
  startRunRecord: vi.fn(async () => ({ id: "run-1" })),
  countRunOutcome: vi.fn(async () => {}),
  finishRunRecord: vi.fn(async () => {}),
}));

vi.mock("@/lib/services/screening/run-record", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/screening/run-record")>()),
  ...mockRunRecord,
}));

import { POST } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1", sourceId: "s1" }) };

const source = {
  id: "s1",
  importBatchId: "batch-1",
  title: "Paper A",
  authors: [],
  publicationDate: null,
  venue: null,
  doi: null,
  abstract: "An abstract",
  originalUrl: null,
  bibtex: null,
  hasPdf: false,
  metadataExtension: null,
  study: {
    parameters: { inclusionCriteria: [{ criterion: "IC1" }], exclusionCriteria: [] },
    researchQuestions: [{ question: "RQ1" }],
  },
};

function makeRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/studies/study-1/sources/s1/check-relevance", {
    method: "POST",
  });
}

function serviceReply(body: object) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })),
  );
}

describe("POST /api/studies/[id]/sources/[sourceId]/check-relevance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Read twice: with its study for the screening, and as it is before the result is stored
    mockPrisma.source.findUnique.mockResolvedValue({
      ...source,
      screeningVerdict: null,
      _count: { personDecisions: 0 },
    });
    mockPrisma.source.update.mockResolvedValue({ analysis: { id: "analysis-1" } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a paper without a decision to review instead of excluding it", async () => {
    serviceReply({
      is_relevant: false,
      needs_review: true,
      confidence: 0,
      reasoning: "LLM error: timeout",
      inclusion_criteria: [],
      exclusion_criteria: [],
    });

    const response = await POST(makeRequest(), routeParams);

    expect(await response.json()).toEqual({ success: true, isRelevant: false, needsReview: true });
    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({ status: "NEEDS_REVIEW", finalDecision: null, needsPdf: false });
    expect(mockPrisma.importBatch.update).not.toHaveBeenCalled();
  });

  it("still excludes a paper the screening ruled out", async () => {
    serviceReply({
      is_relevant: false,
      needs_review: false,
      confidence: 0.9,
      reasoning: "Off topic",
      inclusion_criteria: [],
      exclusion_criteria: [],
    });

    const response = await POST(makeRequest(), routeParams);

    expect(await response.json()).toEqual({ success: true, isRelevant: false, needsReview: false });
    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({
      status: "EXCLUDED",
      screeningVerdict: "EXCLUDE",
      finalDecision: null,
    });
    expect(mockPrisma.importBatch.update.mock.calls[0][0].data).toEqual({
      relevant: { increment: 0 },
      irrelevant: { increment: 1 },
    });
  });

  it("keeps the screening votes as rows of the screening stage", async () => {
    serviceReply({
      is_relevant: true,
      needs_review: false,
      confidence: 0.9,
      reasoning: "Fits",
      inclusion_criteria: [
        {
          criterion: "IC1",
          decision: true,
          voting_details: {
            votes: [
              { provider: "claude", decision: true, confidence: 0.9, reasoning: "a" },
              { provider: "openai", decision: true, confidence: 0.9, reasoning: "b" },
            ],
          },
        },
      ],
      exclusion_criteria: [],
      voting_enabled: true,
      voting_summary: { split_decisions: 0 },
    });

    await POST(makeRequest(), routeParams);

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data.analysis.upsert.update).toMatchObject({
      votingEnabled: true,
      votingSummary: { split_decisions: 0 },
    });
    expect(mockPrisma.analysisVote.updateMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "SCREENING", superseded: false },
      data: { superseded: true },
    });
    const votes = mockPrisma.analysisVote.createMany.mock.calls[0][0].data;
    expect(votes).toHaveLength(2);
    // Each vote points to the run record of this check
    expect(votes.every((v: { runId: string }) => v.runId === "run-1")).toBe(true);
    expect(mockRunRecord.startRunRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: "single",
        paperCount: 1,
        criteria: { researchQuestions: ["RQ1"], inclusionCriteria: ["IC1"], exclusionCriteria: [] },
      }),
    );
    // The result carried no usage, so the run records none
    expect(mockRunRecord.countRunOutcome).toHaveBeenCalledWith("run-1", "include", []);
    expect(mockRunRecord.finishRunRecord).toHaveBeenCalledWith("run-1", 1, 1);
  });
});
