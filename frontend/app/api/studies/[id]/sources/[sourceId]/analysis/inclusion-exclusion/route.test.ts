import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findFirst: vi.fn(), update: vi.fn() },
  sourceAnalysis: { update: vi.fn(), create: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { PUT } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1", sourceId: "s1" }) };

function makeRequest(include: boolean): NextRequest {
  return new NextRequest(
    "http://localhost:3000/api/studies/study-1/sources/s1/analysis/inclusion-exclusion",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inclusionRecommendation: include,
        inclusionReasoning: "Read it myself",
        exclusionReasoning: "",
        confidenceScore: 1,
      }),
    },
  );
}

describe("PUT /api/studies/[id]/sources/[sourceId]/analysis/inclusion-exclusion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.sourceAnalysis.update.mockResolvedValue({ id: "a1" });
  });

  it("records a person's inclusion of a paper the screening excluded", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({
      id: "s1",
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
      analysis: { id: "a1", inclusionCriteria: [], exclusionCriteria: [] },
    });

    await PUT(makeRequest(true), routeParams);

    expect(mockPrisma.source.update.mock.calls[0][0].data).toEqual({
      status: "INCLUDED",
      finalDecision: null,
      personDecisions: {
        create: { fromStatus: "EXCLUDED", toStatus: "INCLUDED", stage: "ABSTRACT" },
      },
    });
  });

  it("only sets the status when it does not change", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({
      id: "s1",
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
      analysis: { id: "a1", inclusionCriteria: [], exclusionCriteria: [] },
    });

    await PUT(makeRequest(false), routeParams);

    expect(mockPrisma.source.update.mock.calls[0][0].data).toEqual({ status: "EXCLUDED" });
  });
});
