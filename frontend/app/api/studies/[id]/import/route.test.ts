import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  study: { findUnique: vi.fn() },
  importBatch: { create: vi.fn(), update: vi.fn() },
  source: { create: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { POST } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

function makeRequest(): NextRequest {
  const form = new FormData();
  form.append("file", new File(["irrelevant"], "export.csv"));
  form.append("databaseSource", "SCOPUS");
  return new NextRequest("http://localhost:3000/api/studies/study-1/import", {
    method: "POST",
    body: form,
  });
}

function parsed(title: string, doi: string, year: number | null = 2024) {
  return {
    title,
    authors: [],
    abstract: "",
    doi,
    url: "",
    venue: "",
    publication_date: year ? String(year) : "",
    year,
  };
}

describe("POST /api/studies/[id]/import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.importBatch.create.mockResolvedValue({ id: "batch-2" });
    let next = 0;
    mockPrisma.source.create.mockImplementation(async () => ({ id: `new-${++next}` }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function parseReturns(records: object[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify(records), { status: 200 })),
    );
  }

  it("keeps records without a DOI on a second import", async () => {
    // A first import stored a record without DOI as "nan", as the old importers did
    mockPrisma.study.findUnique.mockResolvedValue({
      id: "study-1",
      sources: [
        {
          id: "old-1",
          doi: "nan",
          title: "Earlier paper",
          publicationDate: new Date(2023, 0, 1),
          sourceOrigins: ["SCOPUS"],
        },
      ],
    });
    parseReturns([parsed("A new paper without DOI", ""), parsed("Another one", "")]);

    const response = await POST(makeRequest(), routeParams);
    const body = await response.json();

    expect(body.newSourceIds).toEqual(["new-1", "new-2"]);
    expect(body.duplicateCount).toBe(0);
    expect(mockPrisma.source.create.mock.calls[0][0].data.doi).toBeNull();
  });

  it("keeps the authors' keywords and the type of venue", async () => {
    mockPrisma.study.findUnique.mockResolvedValue({ id: "study-1", sources: [] });
    parseReturns([
      {
        ...parsed("A paper with keywords", "10.1145/k1"),
        venue: "Workshop on Planning",
        keywords: ["planning", "large language models"],
        database_specific: { document_type: "Conference paper" },
      },
      parsed("A paper without", "10.1145/k2"),
    ]);

    await POST(makeRequest(), routeParams);

    const [first, second] = mockPrisma.source.create.mock.calls.map(([call]) => call.data);
    expect(first).toMatchObject({
      keywords: ["planning", "large language models"],
      venueType: "WORKSHOP",
    });
    expect(second).toMatchObject({ keywords: [], venueType: null });
  });

  it("drops the second copy of a paper that appears twice in one file", async () => {
    mockPrisma.study.findUnique.mockResolvedValue({ id: "study-1", sources: [] });
    parseReturns([
      parsed("Same paper", "10.1145/x1"),
      parsed("Same Paper.", "https://doi.org/10.1145/X1"),
      parsed("Different paper", ""),
    ]);

    const response = await POST(makeRequest(), routeParams);
    const body = await response.json();

    expect(body.newSourceIds).toEqual(["new-1", "new-2"]);
    expect(body.duplicateCount).toBe(1);
  });

  it("records a new database for a paper already in the study, once", async () => {
    mockPrisma.study.findUnique.mockResolvedValue({
      id: "study-1",
      sources: [
        {
          id: "old-1",
          doi: "10.1145/x1",
          title: "Known paper",
          publicationDate: null,
          sourceOrigins: ["IEEE"],
        },
      ],
    });
    parseReturns([parsed("Known paper", "10.1145/x1"), parsed("Known paper", "")]);

    const response = await POST(makeRequest(), routeParams);
    const body = await response.json();

    expect(body.duplicateCount).toBe(2);
    expect(mockPrisma.source.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.source.update.mock.calls[0][0].data).toEqual({
      sourceOrigins: { push: "SCOPUS" },
    });
  });
});
