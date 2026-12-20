import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { clearScreeningRuns, startScreeningRun } from "@/lib/screening-runs";

const mockPrisma = vi.hoisted(() => ({
  study: { findUnique: vi.fn() },
  screeningRun: { findMany: vi.fn() },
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
  });

  afterEach(() => clearScreeningRuns());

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
  });
});
