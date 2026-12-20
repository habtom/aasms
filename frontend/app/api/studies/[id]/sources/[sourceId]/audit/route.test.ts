import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findFirst: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { PUT } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1", sourceId: "s1" }) };

function put(body: unknown, headers: Record<string, string> = {}) {
  return PUT(
    new NextRequest("http://localhost:3000/api/studies/study-1/sources/s1/audit", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    routeParams,
  );
}

const drawn = {
  id: "s1",
  status: "EXCLUDED",
  finalDecision: null,
  hasPdf: false,
  auditDrawId: "draw-1",
};

describe("PUT /api/studies/[id]/sources/[sourceId]/audit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.source.update.mockResolvedValue({ id: "s1" });
  });

  it("keeping a paper moves it back to Pending and logs the change", async () => {
    mockPrisma.source.findFirst.mockResolvedValue(drawn);

    const response = await put({ decision: "INCLUDE", note: "  Meets IC2 " });

    expect(response.status).toBe(200);
    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({
      auditDecision: "INCLUDE",
      auditNote: "Meets IC2",
      status: "PENDING",
      finalDecision: null,
      needsPdf: true,
      personDecisions: { create: { fromStatus: "EXCLUDED", toStatus: "PENDING" } },
    });
    expect(data.auditDecidedAt).toBeInstanceOf(Date);
  });

  it("confirming an exclusion leaves the status alone", async () => {
    mockPrisma.source.findFirst.mockResolvedValue(drawn);

    await put({ decision: "EXCLUDE" });

    const { data } = mockPrisma.source.update.mock.calls[0][0];
    expect(data).toMatchObject({ auditDecision: "EXCLUDE", auditNote: null });
    expect(data).not.toHaveProperty("status");
    expect(data).not.toHaveProperty("personDecisions");
  });

  it("refuses papers that were not drawn", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({ ...drawn, auditDrawId: null });

    const response = await put({ decision: "EXCLUDE" });

    expect(response.status).toBe(400);
    expect(mockPrisma.source.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown verdict", async () => {
    const response = await put({ decision: "MAYBE" });
    expect(response.status).toBe(400);
  });

  describe("behind the sign-in gate", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("records who gave the verdict", async () => {
      vi.stubEnv("TRUST_GATE_USER", "true");
      mockPrisma.source.findFirst.mockResolvedValue(drawn);

      await put({ decision: "INCLUDE" }, { "x-forwarded-user": "0000-0000-0000-0002" });

      const { data } = mockPrisma.source.update.mock.calls[0][0];
      expect(data.auditDecidedBy).toBe("0000-0000-0000-0002");
      expect(data.personDecisions.create.decidedBy).toBe("0000-0000-0000-0002");
    });

    it("ignores the header on an installation without the gate", async () => {
      mockPrisma.source.findFirst.mockResolvedValue(drawn);

      await put({ decision: "INCLUDE" }, { "x-forwarded-user": "0000-0000-0000-0002" });

      const { data } = mockPrisma.source.update.mock.calls[0][0];
      expect(data.auditDecidedBy).toBeNull();
      expect(data.personDecisions.create).not.toHaveProperty("decidedBy");
    });
  });
});
