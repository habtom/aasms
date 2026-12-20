import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findUnique: vi.fn(), update: vi.fn() },
  importBatch: { update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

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
    mockPrisma.source.findUnique.mockResolvedValue(source);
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
    expect(data).toMatchObject({ status: "EXCLUDED", finalDecision: "EXCLUDE" });
    expect(mockPrisma.importBatch.update.mock.calls[0][0].data).toEqual({
      relevant: undefined,
      irrelevant: { increment: 1 },
      needsPdf: undefined,
    });
  });
});
