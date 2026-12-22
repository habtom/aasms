// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  source: { findMany: vi.fn(), update: vi.fn() },
  sourceAnalysis: { update: vi.fn(), upsert: vi.fn() },
  analysisVote: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  stabilityCheck: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
  stabilityPaper: { update: vi.fn(), count: vi.fn(), findMany: vi.fn() },
  studyParameters: { findUnique: vi.fn() },
  screeningRun: { findUnique: vi.fn(), findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
const runs = vi.hoisted(() => ({
  startRunRecord: vi.fn(),
  countRunOutcome: vi.fn(),
  finishRunRecord: vi.fn(),
  currentSetup: vi.fn(),
}));
vi.mock("@/lib/services/screening/run-record", () => runs);
vi.mock("@/lib/services/screening/estimate", () => ({ estimateForRecord: vi.fn() }));

import {
  StabilityError,
  createStabilityCheck,
  runStabilityCheck,
  stabilityOverview,
} from "./stability-service";

function ndjson(events: unknown[]) {
  return new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", {
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

const result = (relevant: boolean, extra: Record<string, unknown> = {}) => ({
  is_relevant: relevant,
  confidence: 0.9,
  reasoning: "",
  inclusion_criteria: [{ criterion: "I1", decision: relevant }],
  exclusion_criteria: [],
  usage: [{ provider: "claude", model: "m", calls: 1, input_tokens: 10, output_tokens: 2 }],
  ...extra,
});

describe("stability checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runs.startRunRecord.mockResolvedValue({ id: "run-2" });
    runs.countRunOutcome.mockResolvedValue(undefined);
    runs.finishRunRecord.mockResolvedValue(undefined);
    runs.currentSetup.mockResolvedValue({ frontend: {}, config: {} });
    mockPrisma.stabilityCheck.update.mockResolvedValue({});
    mockPrisma.stabilityPaper.update.mockResolvedValue({});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("draws from screened papers and keeps a copy of their first result", async () => {
    mockPrisma.source.findMany
      .mockResolvedValueOnce([
        { id: "a", screeningVerdict: "INCLUDE" },
        { id: "b", screeningVerdict: "EXCLUDE" },
        { id: "c", screeningVerdict: "EXCLUDE" },
      ])
      .mockResolvedValueOnce([
        {
          id: "a",
          screeningVerdict: "INCLUDE",
          analysis: {
            inclusionCriteria: [{ criterion: "I1", decision: true, reasoning: "long" }],
            exclusionCriteria: [],
          },
        },
        { id: "b", screeningVerdict: "EXCLUDE", analysis: null },
      ]);
    mockPrisma.stabilityCheck.create.mockResolvedValue({ id: "check-1" });

    await createStabilityCheck("study-1", 2, "0000-0001", 99);

    // Only papers whose screening analysis is still stored are candidates
    expect(mockPrisma.source.findMany.mock.calls[0][0].where).toMatchObject({
      studyId: "study-1",
      screeningVerdict: { not: null },
      analysis: { is: { votes: { none: { stage: "FULL_TEXT" } } } },
    });
    const data = mockPrisma.stabilityCheck.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      studyId: "study-1",
      seed: 99,
      sampleSize: 2,
      passedOnPopulation: 1,
      excludedPopulation: 2,
      startedBy: "0000-0001",
    });
    expect(data.papers.create).toEqual([
      {
        sourceId: "a",
        firstVerdict: "INCLUDE",
        firstResult: { inclusion: [{ met: true, votes: [] }], exclusion: [] },
      },
      { sourceId: "b", firstVerdict: "EXCLUDE" },
    ]);
  });

  it("refuses to draw before anything is screened", async () => {
    mockPrisma.source.findMany.mockResolvedValue([]);
    await expect(createStabilityCheck("study-1", 10, null)).rejects.toBeInstanceOf(StabilityError);
  });

  it("screens the papers again without touching them, and records the run", async () => {
    mockPrisma.stabilityCheck.findUnique.mockResolvedValue({
      id: "check-1",
      studyId: "study-1",
      papers: [
        { id: "sp-a", source: { id: "a", title: "A", authors: [], publicationDate: null } },
        { id: "sp-b", source: { id: "b", title: "B", authors: [], publicationDate: null } },
        { id: "sp-c", source: { id: "c", title: "C", authors: [], publicationDate: null } },
      ],
      study: {
        researchQuestions: [{ question: "RQ1" }],
        parameters: { inclusionCriteria: [{ criterion: "I1" }], exclusionCriteria: [] },
      },
    });
    mockPrisma.stabilityPaper.count.mockResolvedValue(0);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        ndjson([
          { type: "started", index: 0, total: 3 },
          { type: "progress", index: 1, total: 3, result: result(false) },
          { type: "progress", index: 0, total: 3, result: result(true) },
          {
            type: "progress",
            index: 2,
            total: 3,
            result: result(false, { needs_review: true }),
          },
        ]),
      ),
    );

    const started = await runStabilityCheck("check-1", null);
    await started.done;

    expect(started).toMatchObject({ runId: "run-2", papers: 3 });
    expect(runs.startRunRecord.mock.calls[0][0]).toMatchObject({
      studyId: "study-1",
      stage: "SCREENING",
      trigger: "stability",
      paperCount: 3,
    });
    const updates = Object.fromEntries(
      mockPrisma.stabilityPaper.update.mock.calls.map(([arg]) => [arg.where.id, arg.data]),
    );
    expect(updates["sp-a"]).toMatchObject({
      secondVerdict: "INCLUDE",
      secondResult: { inclusion: [{ met: true, votes: [] }], exclusion: [] },
    });
    expect(updates["sp-b"].secondVerdict).toBe("EXCLUDE");
    expect(updates["sp-c"].secondVerdict).toBe("REVIEW");
    expect(runs.countRunOutcome.mock.calls.map((c) => c[1])).toEqual([
      "exclude",
      "include",
      "review",
    ]);
    expect(runs.finishRunRecord).toHaveBeenCalledWith("run-2", 3, 3, null);
    expect(mockPrisma.stabilityCheck.update).toHaveBeenLastCalledWith({
      where: { id: "check-1" },
      data: { status: "FINISHED" },
    });
    // The papers, their analysis and their votes stay as they are
    expect(mockPrisma.source.update).not.toHaveBeenCalled();
    expect(mockPrisma.sourceAnalysis.update).not.toHaveBeenCalled();
    expect(mockPrisma.sourceAnalysis.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.analysisVote.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.analysisVote.createMany).not.toHaveBeenCalled();
  });

  it("keeps a failed paper for a later run and marks the check stopped", async () => {
    mockPrisma.stabilityCheck.findUnique.mockResolvedValue({
      id: "check-1",
      studyId: "study-1",
      papers: [{ id: "sp-a", source: { id: "a", title: "A", authors: [], publicationDate: null } }],
      study: { researchQuestions: [], parameters: null },
    });
    mockPrisma.stabilityPaper.count.mockResolvedValue(1);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        ndjson([
          { type: "error", index: 0, error: "429", trouble: "lasting" },
          { type: "stopped", reason: "No credit left.", left: 0 },
        ]),
      ),
    );

    await (
      await runStabilityCheck("check-1", null)
    ).done;

    expect(mockPrisma.stabilityPaper.update).toHaveBeenCalledWith({
      where: { id: "sp-a" },
      data: { error: "429" },
    });
    expect(runs.countRunOutcome.mock.calls[0][1]).toBe("failed");
    expect(runs.finishRunRecord).toHaveBeenCalledWith("run-2", 1, 1, "No credit left.");
    expect(mockPrisma.stabilityCheck.update).toHaveBeenLastCalledWith({
      where: { id: "check-1" },
      data: { status: "STOPPED" },
    });
  });

  it("reports a check and reads a check left running by a stopped server as stopped", async () => {
    mockPrisma.stabilityCheck.findMany.mockResolvedValue([
      {
        id: "check-1",
        createdAt: new Date("2026-12-22T10:00:00Z"),
        seed: 5,
        sampleSize: 2,
        passedOnPopulation: 10,
        excludedPopulation: 90,
        status: "RUNNING",
        runId: "run-2",
      },
    ]);
    mockPrisma.stabilityPaper.findMany.mockResolvedValue([
      {
        sourceId: "a",
        firstVerdict: "INCLUDE",
        firstResult: null,
        secondVerdict: "INCLUDE",
        secondResult: null,
        error: null,
        source: { title: "A" },
      },
      {
        sourceId: "b",
        firstVerdict: "EXCLUDE",
        firstResult: null,
        secondVerdict: null,
        secondResult: null,
        error: null,
        source: { title: "B" },
      },
    ]);
    mockPrisma.studyParameters.findUnique.mockResolvedValue(null);
    mockPrisma.screeningRun.findUnique.mockResolvedValue({ config: { mode: "per_criterion" } });
    mockPrisma.analysisVote.findMany.mockResolvedValue([]);
    mockPrisma.screeningRun.findMany.mockResolvedValue([]);

    const overview = await stabilityOverview("study-1");

    expect(overview.check).toMatchObject({ id: "check-1", status: "STOPPED", running: false });
    expect(overview.report).toMatchObject({ sample: 2, screened: 1, waiting: 1 });
    expect(overview.toScreen).toEqual(["b"]);
    expect(overview.notes[0]).toMatch(/first screening is not on record/);
  });
});
