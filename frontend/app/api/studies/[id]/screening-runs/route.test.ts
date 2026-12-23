import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { clearScreeningRuns, startScreeningRun } from "@/lib/screening-runs";

const mockPrisma = vi.hoisted(() => ({
  study: { findUnique: vi.fn() },
  screeningRun: { findMany: vi.fn() },
  analysisVote: { findMany: vi.fn(), groupBy: vi.fn() },
  fixedSetup: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

function run(id: string, status: string, finishedAt: Date | null = null) {
  return { id, studyId: "study-1", status, finishedAt, paperCount: 10, importBatch: null };
}

describe("GET /api/studies/[id]/screening-runs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearScreeningRuns();
    mockPrisma.study.findUnique.mockResolvedValue({
      id: "study-1",
      title: "Calibration",
      status: "ACTIVE",
    });
    mockPrisma.analysisVote.findMany.mockResolvedValue([]);
    mockPrisma.fixedSetup.findMany.mockResolvedValue([]);
  });

  afterEach(() => clearScreeningRuns());

  it("says how each screening of titles and abstracts stands to the fixed set-up", async () => {
    const config = (model: string) => ({
      mode: "per_criterion",
      voting: true,
      promptFingerprint: "d1e8fc5f1057",
      models: [{ provider: "openai", model, temperature: null }],
    });
    const criteria = {
      researchQuestions: [],
      inclusionCriteria: ["It plans"],
      exclusionCriteria: [],
    };
    const screening = (
      id: string,
      startedAt: string,
      model = "gpt-6.1-terra",
      stage = "SCREENING",
    ) => ({
      ...run(id, "FINISHED", new Date()),
      stage,
      startedAt: new Date(startedAt),
      config: config(model),
      criteria,
      usage: [],
    });
    mockPrisma.screeningRun.findMany.mockResolvedValue([
      screening("update", "2027-02-01T09:00:00Z", "gpt-6-luna"),
      screening("full-text", "2027-01-20T09:00:00Z", "gpt-6-luna", "FULL_TEXT"),
      screening("stability", "2027-01-05T13:00:00Z"),
      screening("main", "2027-01-05T10:00:00Z"),
    ]);
    mockPrisma.fixedSetup.findMany.mockResolvedValue([
      {
        id: "fix-1",
        runId: "main",
        config: config("gpt-6.1-terra"),
        criteria,
        served: null,
        note: "main run of the calibration",
        fixedBy: null,
        createdAt: new Date("2027-01-05T12:00:00Z"),
        liftedAt: null,
      },
    ]);

    const response = await GET(
      new NextRequest("http://localhost:3000/api/studies/study-1/screening-runs"),
      routeParams,
    );
    const { runs, fixedSetup } = await response.json();

    expect(fixedSetup).toMatchObject({
      id: "fix-1",
      runId: "main",
      fixedAt: "2027-01-05T12:00:00.000Z",
      note: "main run of the calibration",
    });
    const states = runs.map((r: { id: string; setup: { state: string } | null }) => [
      r.id,
      r.setup?.state ?? null,
    ]);
    expect(states).toEqual([
      ["update", "differs"],
      ["full-text", null],
      ["stability", "same"],
      ["main", "fixed"],
    ]);
    expect(runs[0].setup.differences).toEqual([
      { what: "Model of OpenAI", fixed: "gpt-6.1-terra", here: "gpt-6-luna" },
    ]);
  });

  it("marks a run the server no longer works on as stopped", async () => {
    mockPrisma.screeningRun.findMany.mockResolvedValue([
      run("live", "RUNNING"),
      run("orphan", "RUNNING"),
      run("done", "FINISHED", new Date()),
    ]);
    startScreeningRun("study-1", ["s1"], Date.now(), "live");

    const response = await GET(
      new NextRequest("http://localhost:3000/api/studies/study-1/screening-runs"),
      routeParams,
    );
    const { runs } = await response.json();

    expect(runs.map((r: { id: string; status: string }) => [r.id, r.status])).toEqual([
      ["live", "RUNNING"],
      ["orphan", "STOPPED"],
      ["done", "FINISHED"],
    ]);
    expect(runs[1].endRecorded).toBe(false);
  });

  it("says by model which votes failed, and why", async () => {
    mockPrisma.screeningRun.findMany.mockResolvedValue([
      run("r1", "FINISHED", new Date()),
      run("r2", "FINISHED", new Date()),
    ]);
    const claude = { provider: "claude", model: "claude-haiku" };
    const openai = { provider: "openai", model: "gpt" };
    const declined = "the model declined to answer (frontier_llm)";
    const limit = (used: number) =>
      `Rate limit reached in organization org-Ab12 on tokens: used ${used}. Try again in ${used}ms`;
    mockPrisma.analysisVote.findMany.mockResolvedValue([
      { ...claude, runId: "r1", analysisId: "a", error: limit(1200) },
      { ...claude, runId: "r1", analysisId: "a", error: declined },
      { ...claude, runId: "r1", analysisId: "b", error: declined },
      { ...openai, runId: "r1", analysisId: "b", error: limit(1200) },
      { ...openai, runId: "r1", analysisId: "c", error: limit(90) },
    ]);
    mockPrisma.analysisVote.groupBy.mockResolvedValue([
      { ...openai, runId: "r1", _count: { _all: 9 } },
      { ...claude, runId: "r1", _count: { _all: 9 } },
      { provider: "gemini", model: "gemini", runId: "r1", _count: { _all: 9 } },
    ]);

    const response = await GET(
      new NextRequest("http://localhost:3000/api/studies/study-1/screening-runs"),
      routeParams,
    );
    const { runs } = await response.json();
    expect(runs[0].failedVotes).toEqual([
      {
        ...claude,
        failed: 3,
        votes: 9,
        papers: 2,
        reasons: [
          { reason: declined, count: 2 },
          { reason: limit(1200), count: 1 },
        ],
      },
      // The same trouble with other numbers in it counts as one reason
      { ...openai, failed: 2, votes: 9, papers: 2, reasons: [{ reason: limit(1200), count: 2 }] },
    ]);
    expect(runs[1].failedVotes).toEqual([]);
  });

  it("offers the list as a JSON file", async () => {
    mockPrisma.screeningRun.findMany.mockResolvedValue([run("done", "FINISHED", new Date())]);

    const response = await GET(
      new NextRequest("http://localhost:3000/api/studies/study-1/screening-runs?download=1"),
      routeParams,
    );

    expect(response.headers.get("Content-Disposition")).toContain("screening-runs.json");
    const file = JSON.parse(await response.text());
    expect(file.study.title).toBe("Calibration");
    expect(file.runs).toHaveLength(1);
    expect(file.fixedSetup).toBeNull();
  });
});
