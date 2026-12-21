// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const service = vi.hoisted(() => {
  class StabilityError extends Error {
    constructor(
      message: string,
      public status = 400,
    ) {
      super(message);
    }
  }
  return {
    StabilityError,
    createStabilityCheck: vi.fn(),
    stabilityOverview: vi.fn(),
    runStabilityCheck: vi.fn(),
    isStabilityRunning: vi.fn(),
  };
});
vi.mock("@/lib/services/stability/stability-service", () => service);
const mockPrisma = vi.hoisted(() => ({
  stabilityCheck: { findFirst: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET, POST } from "./route";
import { DELETE } from "./[checkId]/route";
import { POST as RUN } from "./[checkId]/run/route";

const base = "http://localhost/api/studies/study-1/stability-checks";
const params = { params: Promise.resolve({ id: "study-1" }) };
const checkParams = { params: Promise.resolve({ id: "study-1", checkId: "check-1" }) };
const post = (body: unknown) =>
  POST(
    new NextRequest(base, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
    params,
  );

describe("/api/studies/[id]/stability-checks", () => {
  beforeEach(() => vi.clearAllMocks());

  it("draws a sample of the size asked for, 50 by default", async () => {
    service.createStabilityCheck.mockResolvedValue({ id: "check-1", sampleSize: 40, seed: 7 });
    const response = await post({ size: 40 });
    expect(response.status).toBe(201);
    expect(service.createStabilityCheck).toHaveBeenCalledWith("study-1", 40, null);
    await post({});
    expect(service.createStabilityCheck).toHaveBeenLastCalledWith("study-1", 50, null);
  });

  it("refuses a sample size out of range", async () => {
    expect((await post({ size: 1 })).status).toBe(400);
    expect((await post({ size: 401 })).status).toBe(400);
    expect((await post({ size: 2.5 })).status).toBe(400);
    expect(service.createStabilityCheck).not.toHaveBeenCalled();
  });

  it("says why a draw is not possible", async () => {
    service.createStabilityCheck.mockRejectedValue(
      new service.StabilityError("No screened papers to draw from yet."),
    );
    const response = await post({ size: 10 });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/No screened papers/);
  });

  it("reports the check asked for", async () => {
    service.stabilityOverview.mockResolvedValue({ checks: [], check: null });
    await GET(new NextRequest(`${base}?check=check-9`), params);
    expect(service.stabilityOverview).toHaveBeenCalledWith("study-1", "check-9");
  });

  it("starts the second screening and answers before it ends", async () => {
    mockPrisma.stabilityCheck.findFirst.mockResolvedValue({ id: "check-1" });
    let finish: () => void = () => {};
    service.runStabilityCheck.mockResolvedValue({
      runId: "run-2",
      papers: 12,
      done: new Promise<void>((resolve) => (finish = resolve)),
    });
    const response = await RUN(
      new NextRequest(`${base}/check-1/run`, { method: "POST" }),
      checkParams,
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ runId: "run-2", papers: 12 });
    finish();
  });

  it("refuses a check of another study, and one that is running", async () => {
    mockPrisma.stabilityCheck.findFirst.mockResolvedValue(null);
    const missing = await RUN(
      new NextRequest(`${base}/check-1/run`, { method: "POST" }),
      checkParams,
    );
    expect(missing.status).toBe(404);

    mockPrisma.stabilityCheck.findFirst.mockResolvedValue({ id: "check-1" });
    service.runStabilityCheck.mockRejectedValue(
      new service.StabilityError("This check is being screened right now.", 409),
    );
    const busy = await RUN(new NextRequest(`${base}/check-1/run`, { method: "POST" }), checkParams);
    expect(busy.status).toBe(409);
  });

  it("removes a check unless it is being screened", async () => {
    service.isStabilityRunning.mockReturnValue(true);
    const busy = await DELETE(
      new NextRequest(`${base}/check-1`, { method: "DELETE" }),
      checkParams,
    );
    expect(busy.status).toBe(409);

    service.isStabilityRunning.mockReturnValue(false);
    mockPrisma.stabilityCheck.deleteMany.mockResolvedValue({ count: 1 });
    const done = await DELETE(
      new NextRequest(`${base}/check-1`, { method: "DELETE" }),
      checkParams,
    );
    expect(done.status).toBe(200);
    expect(mockPrisma.stabilityCheck.deleteMany).toHaveBeenCalledWith({
      where: { id: "check-1", studyId: "study-1" },
    });
  });
});
