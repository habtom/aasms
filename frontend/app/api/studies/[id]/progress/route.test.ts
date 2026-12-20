import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { count: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

describe("GET /api/studies/[id]/progress", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.source.count.mockResolvedValue(0);
  });

  it("counts papers the screening excluded by their status", async () => {
    await GET(new NextRequest("http://localhost:3000/api/studies/study-1/progress"), {
      params: Promise.resolve({ id: "study-1" }),
    });

    const wheres = mockPrisma.source.count.mock.calls.map((call) => call[0].where);
    expect(wheres).toContainEqual({
      studyId: "study-1",
      OR: [{ finalDecision: "EXCLUDE" }, { status: "EXCLUDED" }],
    });
  });
});
