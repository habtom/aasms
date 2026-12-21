// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  knownPaper: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  source: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { DELETE, GET, POST } from "./route";

const params = { params: Promise.resolve({ id: "study-1" }) };
const url = "http://localhost/api/studies/study-1/known-papers";

function upload(csv: string) {
  const form = new FormData();
  form.append("file", new Blob([csv], { type: "text/csv" }), "known.csv");
  return POST(new NextRequest(url, { method: "POST", body: form }), params);
}

describe("/api/studies/[id]/known-papers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockResolvedValue([]);
  });

  it("stores the known papers of a CSV, replacing the earlier list", async () => {
    const response = await upload("Title;DOI;Year\nSayPlan;10.1000/abc;2023\n;;2020\nOther;;\n");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ saved: 2, skipped: [3], repeated: 0 });
    expect(mockPrisma.knownPaper.deleteMany).toHaveBeenCalledWith({
      where: { studyId: "study-1" },
    });
    expect(mockPrisma.knownPaper.createMany).toHaveBeenCalledWith({
      data: [
        { studyId: "study-1", title: "SayPlan", doi: "10.1000/abc", year: 2023, note: null },
        { studyId: "study-1", title: "Other", doi: null, year: null, note: null },
      ],
    });
  });

  it("refuses a file without a title or DOI column", async () => {
    const response = await upload("Authors,Venue\nA,B\n");
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/Title.*DOI/);
  });

  it("reports what the search found and the screening decided", async () => {
    mockPrisma.knownPaper.findMany.mockResolvedValue([
      { id: "k1", title: "SayPlan", doi: "10.1000/abc", year: 2023, note: null },
      { id: "k2", title: "Missing paper", doi: null, year: null, note: "expert" },
    ]);
    mockPrisma.source.findMany
      .mockResolvedValueOnce([{ id: "s1", doi: "10.1000/ABC", title: "SayPlan: grounding" }])
      .mockResolvedValueOnce([
        {
          id: "s1",
          title: "SayPlan: grounding",
          doi: "10.1000/ABC",
          status: "EXCLUDED",
          screeningVerdict: "EXCLUDE",
          finalDecision: null,
          analysis: {
            inclusionCriteria: [{ criterion: "Long-horizon planning", decision: false }],
            exclusionCriteria: [],
          },
        },
      ]);

    const response = await GET(new NextRequest(url), params);
    const body = await response.json();

    expect(body.summary).toMatchObject({ known: 2, found: 1, missed: 1 });
    expect(body.papers[0]).toMatchObject({
      match: "doi",
      source: { id: "s1", standing: "excluded", excludedBy: ["Long-horizon planning"] },
    });
    expect(body.papers[1]).toMatchObject({ match: "none", source: null });
  });

  it("downloads one row per known paper", async () => {
    mockPrisma.knownPaper.findMany.mockResolvedValue([
      { id: "k2", title: "Missing paper", doi: null, year: null, note: "expert" },
    ]);
    mockPrisma.source.findMany.mockResolvedValue([]);

    const response = await GET(new NextRequest(`${url}?download=1`), params);
    const text = await response.text();

    expect(response.headers.get("Content-Type")).toMatch(/text\/csv/);
    const [header, row] = text.replace(/^\uFEFF/, "").split("\r\n");
    expect(header.startsWith('"known_title","known_doi","known_year","note","found"')).toBe(true);
    expect(row.startsWith('"Missing paper","","","expert","no"')).toBe(true);
  });

  it("answers an empty check when there are no known papers", async () => {
    mockPrisma.knownPaper.findMany.mockResolvedValue([]);
    const body = await (await GET(new NextRequest(url), params)).json();
    expect(body).toEqual({ papers: [], summary: null });
  });

  it("removes the known papers", async () => {
    mockPrisma.knownPaper.deleteMany.mockResolvedValue({ count: 3 });
    const body = await (await DELETE(new NextRequest(url, { method: "DELETE" }), params)).json();
    expect(body).toEqual({ removed: 3 });
  });
});
