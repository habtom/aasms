import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  study: { findUnique: vi.fn() },
  source: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

function makeRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost:3000/api/studies/study-1/sources/export/votes${query}`);
}

const paper = {
  id: "s1",
  title: "A paper",
  doi: null,
  publicationDate: null,
  status: "EXCLUDED",
  finalDecision: null,
  screeningVerdict: "EXCLUDE",
  personDecisions: [],
  importBatch: null,
  analysis: {
    votes: [
      {
        stage: "SCREENING",
        criterionType: "INCLUSION",
        criterionIndex: 0,
        criterionText: "IC1",
        provider: "claude",
        model: "claude-haiku-4-5-20251001",
        decision: false,
        confidence: 0.8,
        reasoning: "off topic",
        error: null,
        createdAt: new Date("2026-12-20T10:00:00Z"),
      },
    ],
  },
};

describe("GET /api/studies/[id]/sources/export/votes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.study.findUnique.mockResolvedValue({ id: "study-1", title: "Hybrid planning SMS" });
    mockPrisma.source.findMany.mockResolvedValue([paper]);
  });

  it("returns every vote of the study as a CSV download", async () => {
    const response = await GET(makeRequest(), routeParams);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="hybrid-planning-sms-votes-all-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const text = await response.text();
    expect(text).toContain('"claude","claude-haiku-4-5-20251001","no","0.8"');
    // No stage filter: votes of every stage
    const query = mockPrisma.source.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ studyId: "study-1" });
    // Of papers screened more than once, the latest votes
    expect(query.select.analysis.select.votes.where).toEqual({ superseded: false });
  });

  it("can limit the file to the votes of one stage", async () => {
    await GET(makeRequest("?stage=SCREENING"), routeParams);

    const query = mockPrisma.source.findMany.mock.calls[0][0];
    expect(query.select.analysis.select.votes.where).toEqual({
      stage: "SCREENING",
      superseded: false,
    });
  });

  it("gives the votes of every run when asked", async () => {
    await GET(makeRequest("?stage=SCREENING&runs=all"), routeParams);

    const query = mockPrisma.source.findMany.mock.calls[0][0];
    expect(query.select.analysis.select.votes.where).toEqual({ stage: "SCREENING" });
  });

  it("rejects an unknown stage", async () => {
    const response = await GET(makeRequest("?stage=abstract"), routeParams);

    expect(response.status).toBe(400);
    expect(mockPrisma.source.findMany).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown study", async () => {
    mockPrisma.study.findUnique.mockResolvedValue(null);

    const response = await GET(makeRequest(), routeParams);

    expect(response.status).toBe(404);
  });
});
