import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { clearScreeningRuns, startScreeningRun } from "@/lib/screening-runs";

const mockPrisma = vi.hoisted(() => ({
  source: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };
const longAgo = new Date(Date.now() - 60 * 60 * 1000);

describe("GET /api/studies/[id]/screening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearScreeningRuns();
  });

  afterEach(() => clearScreeningRuns());

  it("lists the papers a stopped screening left behind and the runs going on", async () => {
    // The papers that can be screened again are asked for second
    mockPrisma.source.findMany.mockResolvedValueOnce([
      { id: "left", status: "ANALYZING_INCLUSION", updatedAt: longAgo, analysis: null },
      { id: "running", status: "ANALYZING_INCLUSION", updatedAt: longAgo, analysis: null },
      // A paper in the full-text step, which the screening already handled
      { id: "full-text", status: "ANALYZING_INCLUSION", updatedAt: longAgo, analysis: { id: "a" } },
    ]);
    mockPrisma.source.findMany.mockResolvedValueOnce([{ id: "done", screeningVerdict: "INCLUDE" }]);
    startScreeningRun("study-1", ["running", "other"]);

    const response = await GET(
      new NextRequest("http://localhost:3000/api/studies/study-1/screening"),
      routeParams,
    );
    const body = await response.json();

    expect(body.leftBehindIds).toEqual(["left"]);
    expect(body.screenedIds).toEqual(["done"]);
    expect(body.running).toEqual([expect.objectContaining({ total: 2, done: 0 })]);
    expect(mockPrisma.source.findMany.mock.calls[0][0].where).toEqual({
      studyId: "study-1",
      status: "ANALYZING_INCLUSION",
    });
  });
});
