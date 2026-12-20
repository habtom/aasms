import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

const mockPrisma = vi.hoisted(() => ({
  screeningRun: { create: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import {
  anyLocalChanges,
  commonImportBatch,
  countRunOutcome,
  finishRunRecord,
  runConfig,
  startRunRecord,
} from "./run-record";

const config = {
  version: { commit: "abc1234", committedAt: null, localChanges: false },
  mode: "per_criterion" as const,
  voting: true,
  models: [{ provider: "claude", model: "claude-haiku-4-5", temperature: 0.1 }],
  prompt_fingerprint: "0123456789ab",
  test_mode: false,
};

describe("run record helpers", () => {
  it("tells whether either service ran changed code", () => {
    expect(anyLocalChanges(false, false)).toBe(false);
    expect(anyLocalChanges(true, false)).toBe(true);
    expect(anyLocalChanges(false, true)).toBe(true);
    expect(anyLocalChanges(false, null)).toBeNull();
  });

  it("stores the set-up in the app's names, or nothing when the service was silent", () => {
    expect(runConfig(config)).toEqual({
      mode: "per_criterion",
      voting: true,
      models: config.models,
      promptFingerprint: "0123456789ab",
      testMode: false,
    });
    expect(runConfig(null)).toBe(Prisma.DbNull);
  });

  it("names the import only when all papers came from it", () => {
    expect(commonImportBatch([{ importBatchId: "b1" }, { importBatchId: "b1" }])).toBe("b1");
    expect(commonImportBatch([{ importBatchId: "b1" }, { importBatchId: null }])).toBeNull();
  });
});

describe("run record", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.screeningRun.create.mockResolvedValue({ id: "run-1" });
  });

  it("is written with the versions, set-up and criteria", async () => {
    await startRunRecord({
      studyId: "study-1",
      stage: "SCREENING",
      trigger: "import",
      paperCount: 30,
      importBatchId: "b1",
      criteria: { researchQuestions: ["RQ1"], inclusionCriteria: ["IC1"], exclusionCriteria: [] },
      setup: {
        frontend: { commit: "abc1234", committedAt: null, localChanges: false },
        config,
      },
    });

    expect(mockPrisma.screeningRun.create.mock.calls[0][0].data).toEqual({
      studyId: "study-1",
      stage: "SCREENING",
      trigger: "import",
      startedBy: null,
      paperCount: 30,
      importBatchId: "b1",
      frontendCommit: "abc1234",
      serviceCommit: "abc1234",
      localChanges: false,
      config: expect.objectContaining({ promptFingerprint: "0123456789ab" }),
      criteria: { researchQuestions: ["RQ1"], inclusionCriteria: ["IC1"], exclusionCriteria: [] },
    });
  });

  it("counts each outcome in its own column", async () => {
    await countRunOutcome("run-1", "review");
    expect(mockPrisma.screeningRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { needsReview: { increment: 1 } },
    });
  });

  it("ends as finished only when every paper was handled", async () => {
    await finishRunRecord("run-1", 30, 30);
    await finishRunRecord("run-2", 12, 30);
    const [finished, stopped] = mockPrisma.screeningRun.update.mock.calls.map((c) => c[0].data);
    expect(finished.status).toBe("FINISHED");
    expect(stopped.status).toBe("STOPPED");
    expect(stopped.finishedAt).toBeInstanceOf(Date);
  });
});
