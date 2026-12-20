import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => {
  const mock = {
    source: { findMany: vi.fn(), updateMany: vi.fn() },
    auditDraw: { findMany: vi.fn(), create: vi.fn() },
    importBatch: { findMany: vi.fn() },
    $transaction: vi.fn(),
  };
  mock.$transaction.mockImplementation(async (fn: (tx: typeof mock) => unknown) => fn(mock));
  return mock;
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET, POST } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };
const agreed = { votingEnabled: true, votingSummary: { split_decisions: 0 } };
const split = { votingEnabled: true, votingSummary: { split_decisions: 2 } };

function excluded(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    importBatchId: "b1",
    status: "EXCLUDED",
    screeningVerdict: "EXCLUDE",
    auditDrawId: null,
    auditDecision: null,
    analysis: agreed,
    ...overrides,
  };
}

function post(body: unknown) {
  return POST(
    new NextRequest("http://localhost:3000/api/studies/study-1/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    routeParams,
  );
}

/** 25 agreed exclusions and 2 split ones in import b1 */
const pool = [
  ...Array.from({ length: 25 }, (_, i) => excluded(`p${String(i).padStart(2, "0")}`)),
  excluded("split-1", { analysis: split }),
  excluded("split-2", { analysis: split }),
];

describe("/api/studies/[id]/audit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.importBatch.findMany.mockResolvedValue([
      { id: "b1", fileName: "ieee.csv", databaseSource: "IEEE" },
    ]);
    mockPrisma.auditDraw.findMany.mockResolvedValue([]);
    mockPrisma.auditDraw.create.mockImplementation(async ({ data }) => ({ id: "draw-1", ...data }));
    // First call: the overview; second call: the candidates to draw from
    mockPrisma.source.findMany.mockResolvedValue(pool);
  });

  it("GET gives the state for each import", async () => {
    const response = await GET(
      new NextRequest("http://localhost:3000/api/studies/study-1/audit"),
      routeParams,
    );
    const { batches } = await response.json();

    expect(batches).toEqual([
      expect.objectContaining({ importBatchId: "b1", eligible: 25, next: "draw" }),
    ]);
  });

  it("draws 10% of the agreed exclusions with a logged seed", async () => {
    const response = await post({ importBatchId: "b1", kind: "SAMPLE", seed: 4711 });

    expect(response.status).toBe(201);
    const { data } = mockPrisma.auditDraw.create.mock.calls[0][0];
    expect(data).toEqual({
      studyId: "study-1",
      importBatchId: "b1",
      kind: "SAMPLE",
      fraction: 0.1,
      seed: 4711,
      populationSize: 25,
      sampleSize: 3,
    });
    const { where } = mockPrisma.source.updateMany.mock.calls[0][0];
    expect(where.id.in).toHaveLength(3);
    expect(where.id.in.some((id: string) => id.startsWith("split"))).toBe(false);
  });

  it("draws the same papers again for the same seed", async () => {
    await post({ importBatchId: "b1", kind: "SAMPLE", seed: 4711 });
    await post({ importBatchId: "b1", kind: "SAMPLE", seed: 4711 });
    const [first, second] = mockPrisma.source.updateMany.mock.calls.map((c) => c[0].where.id.in);
    expect(second).toEqual(first);
  });

  it("refuses to draw while the screening of the import is still running", async () => {
    mockPrisma.source.findMany.mockResolvedValue([
      ...pool,
      excluded("waiting", { status: "ANALYZING_INCLUSION", screeningVerdict: null }),
    ]);

    const response = await post({ importBatchId: "b1", kind: "SAMPLE" });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/1 papers are still waiting/);
    expect(mockPrisma.auditDraw.create).not.toHaveBeenCalled();
  });

  it("refuses a second sample of the same import", async () => {
    mockPrisma.auditDraw.findMany.mockResolvedValue([
      {
        id: "draw-1",
        importBatchId: "b1",
        kind: "SAMPLE",
        fraction: 0.1,
        seed: 1,
        populationSize: 25,
        sampleSize: 3,
        createdAt: new Date(),
      },
    ]);

    const response = await post({ importBatchId: "b1", kind: "SAMPLE" });

    expect(response.status).toBe(409);
  });

  it("adds all other agreed exclusions only after the sample found one to keep", async () => {
    const sampleDraw = {
      id: "draw-1",
      importBatchId: "b1",
      kind: "SAMPLE",
      fraction: 0.1,
      seed: 1,
      populationSize: 25,
      sampleSize: 1,
      createdAt: new Date(),
    };
    mockPrisma.auditDraw.findMany.mockResolvedValue([sampleDraw]);
    const confirmed = pool.map((s, i) =>
      i === 0 ? { ...s, auditDrawId: "draw-1", auditDecision: "EXCLUDE" } : s,
    );
    mockPrisma.source.findMany.mockResolvedValue(confirmed);

    const refused = await post({ importBatchId: "b1", kind: "FULL" });
    expect(refused.status).toBe(409);

    const kept = pool.map((s, i) =>
      i === 0 ? { ...s, auditDrawId: "draw-1", auditDecision: "INCLUDE" } : s,
    );
    mockPrisma.source.findMany
      .mockResolvedValueOnce(kept)
      .mockResolvedValueOnce(kept.filter((s) => !s.auditDrawId));

    const response = await post({ importBatchId: "b1", kind: "FULL" });

    expect(response.status).toBe(201);
    expect(mockPrisma.auditDraw.create.mock.calls[0][0].data).toMatchObject({
      kind: "FULL",
      fraction: 1,
      seed: null,
      populationSize: 24,
      sampleSize: 24,
    });
  });

  it("rejects a request without a kind", async () => {
    const response = await post({ importBatchId: "b1" });
    expect(response.status).toBe(400);
  });
});
