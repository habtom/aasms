import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  referenceDecision: { groupBy: vi.fn(), findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

function decision(
  id: string,
  human: "INCLUDE" | "EXCLUDE",
  verdict: "INCLUDE" | "EXCLUDE" | "REVIEW" | null,
) {
  return {
    decision: human,
    source: {
      id,
      title: `Paper ${id}`,
      doi: null,
      screeningVerdict: verdict,
      analysis: {
        inclusionCriteria: [{ criterion: "IC1", decision: verdict !== "EXCLUDE", reasoning: "r" }],
        exclusionCriteria: [],
      },
    },
  };
}

function get(query = "") {
  return GET(
    new NextRequest(`http://localhost:3000/api/studies/study-1/evaluation${query}`),
    routeParams,
  );
}

describe("GET /api/studies/[id]/evaluation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.referenceDecision.groupBy.mockResolvedValue([
      { rater: "Habtom", _count: { _all: 50 } },
      { rater: "Marc", _count: { _all: 4 } },
    ]);
    mockPrisma.referenceDecision.findMany.mockResolvedValue([
      decision("a", "INCLUDE", "INCLUDE"),
      decision("b", "INCLUDE", "EXCLUDE"),
      decision("c", "EXCLUDE", "REVIEW"),
      decision("d", "EXCLUDE", null),
    ]);
  });

  it("measures the screening against the chosen person and lists the misses", async () => {
    const body = await (await get("?rater=Marc")).json();

    expect(body.rater).toBe("Marc");
    expect(body.raters).toEqual([
      { rater: "Habtom", count: 50 },
      { rater: "Marc", count: 4 },
    ]);
    expect(mockPrisma.referenceDecision.findMany.mock.calls[0][0].where).toEqual({
      studyId: "study-1",
      rater: "Marc",
    });
    expect(body.evaluation).toMatchObject({
      compared: 3,
      notScreened: 1,
      recall: { count: 1, total: 2 },
    });
    expect(body.misses).toEqual([
      {
        sourceId: "b",
        title: "Paper b",
        doi: null,
        criteria: [{ type: "inclusion", criterion: "IC1", reasoning: "r" }],
      },
    ]);
  });

  it("gives one CSV row per paper", async () => {
    const response = await get("?rater=Marc&download=1");
    const text = await response.text();
    const lines = text.trim().split("\r\n");

    expect(response.headers.get("Content-Disposition")).toContain("screening-vs-Marc.csv");
    expect(lines).toHaveLength(5);
    expect(lines[2]).toContain('"INCLUDE","EXCLUDE","no","no","IC1"');
    expect(lines[4]).toContain('"NOT_SCREENED"');
  });

  it("answers with no evaluation before anyone's decisions are uploaded", async () => {
    mockPrisma.referenceDecision.groupBy.mockResolvedValue([]);
    const body = await (await get()).json();
    expect(body).toEqual({ raters: [], rater: null, evaluation: null, misses: [] });
  });
});
