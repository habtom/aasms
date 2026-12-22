import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { clearScreeningRuns, startScreeningRun } from "@/lib/screening-runs";

const mockPrisma = vi.hoisted(() => ({
  source: { findMany: vi.fn() },
  screeningRun: { findMany: vi.fn() },
  screeningRunResult: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };
const longAgo = new Date(Date.now() - 60 * 60 * 1000);

describe("GET /api/studies/[id]/screening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearScreeningRuns();
    mockPrisma.screeningRun.findMany.mockResolvedValue([]);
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

  const get = async () =>
    (
      await GET(new NextRequest("http://localhost:3000/api/studies/study-1/screening"), routeParams)
    ).json();
  const problem = "Google answers no more: a quota of the key's project is used up.";
  const stopped = {
    id: "run",
    trigger: "import",
    status: "STOPPED",
    startedAt: new Date(Date.now() - 10_000),
    finishedAt: new Date(Date.now() - 5000),
    problem,
    paperCount: 3,
    included: 1,
    excluded: 1,
    needsReview: 0,
    config: null,
    criteria: {},
  };

  it("says why the last screening stopped, and lists what it left at once", async () => {
    mockPrisma.source.findMany
      .mockResolvedValueOnce([
        {
          id: "left",
          status: "ANALYZING_INCLUSION",
          updatedAt: new Date(Date.now() - 20_000),
          analysis: null,
        },
        // Of an import after the run, which waits to be confirmed
        { id: "new", status: "ANALYZING_INCLUSION", updatedAt: new Date(), analysis: null },
      ])
      .mockResolvedValueOnce([]);
    mockPrisma.screeningRun.findMany.mockResolvedValue([stopped]);
    expect(await get()).toMatchObject({ leftBehindIds: ["left"], problem, rest: null });
  });

  it("knows which papers a repeated screening did not reach", async () => {
    const screened = ["a", "b", "c"].map((id) => ({ id, screeningVerdict: "INCLUDE" }));
    const answer = (runs: object[], reached: string[]) => {
      mockPrisma.source.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(screened);
      mockPrisma.screeningRun.findMany.mockResolvedValue(runs);
      mockPrisma.screeningRunResult.findMany.mockResolvedValue(
        reached.map((sourceId) => ({ sourceId })),
      );
      return get();
    };
    const again = { ...stopped, trigger: "again" };
    expect(await answer([again], ["a", "b"])).toMatchObject({
      problem: null,
      rest: { ids: ["c"], total: 3, problem },
    });
    // Until the rest has been screened as well
    const resumed = { ...again, id: "next", trigger: "resume", problem: null };
    const done = { ...resumed, paperCount: 1, included: 1, excluded: 0 };
    expect((await answer([again, done], ["a", "b", "c"])).rest).toBeNull();
    // And not while it is being screened
    startScreeningRun("study-1", ["c"]);
    expect((await answer([again], ["a", "b"])).rest).toBeNull();
  });
});
