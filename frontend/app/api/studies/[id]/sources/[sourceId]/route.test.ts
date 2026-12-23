import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findFirst: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/db", () => ({
  prisma: mockPrisma,
}));

import { GET, PATCH } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1", sourceId: "source-1" }) };

function makeRequest(body: object): NextRequest {
  return new NextRequest("http://localhost:3000/api/studies/study-1/sources/source-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function updatedData() {
  return mockPrisma.source.update.mock.calls[0][0].data;
}

describe("PATCH /api/studies/[id]/sources/[sourceId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.source.findFirst.mockResolvedValue({ id: "source-1", studyId: "study-1" });
    mockPrisma.source.update.mockResolvedValue({ id: "source-1" });
  });

  it("turns a year into a publication date and never passes `year` to Prisma", async () => {
    const response = await PATCH(makeRequest({ title: "Paper", year: "2021" }), routeParams);

    expect(response.status).toBe(200);
    const data = updatedData();
    expect(data).not.toHaveProperty("year");
    expect((data.publicationDate as Date).toISOString()).toBe("2021-12-31T00:00:00.000Z");
  });

  it("drops an empty year, which the metadata editor sends on most saves", async () => {
    const response = await PATCH(makeRequest({ title: "Paper", year: "" }), routeParams);

    expect(response.status).toBe(200);
    const data = updatedData();
    expect(data).not.toHaveProperty("year");
    expect(data.title).toBe("Paper");
  });

  it("logs a status that a person sets and lets it overturn an exclusion", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({
      id: "source-1",
      studyId: "study-1",
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
    });

    const response = await PATCH(makeRequest({ status: "PENDING" }), routeParams);

    expect(response.status).toBe(200);
    expect(updatedData()).toMatchObject({
      status: "PENDING",
      finalDecision: null,
      personDecisions: { create: { fromStatus: "EXCLUDED", toStatus: "PENDING" } },
    });
  });

  it("logs nothing when a metadata save sends the unchanged status", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({
      id: "source-1",
      studyId: "study-1",
      status: "PENDING",
      finalDecision: null,
    });

    await PATCH(makeRequest({ title: "Paper", status: "PENDING" }), routeParams);

    expect(updatedData()).not.toHaveProperty("personDecisions");
  });
});

describe("GET /api/studies/[id]/sources/[sourceId]", () => {
  const stored = {
    id: "source-1",
    studyId: "study-1",
    hasPdf: true,
    storagePath: "studies/study-1/sources/source-1.pdf",
    personDecisions: [],
    auditDecidedBy: null,
  };
  const scan = {
    path: stored.storagePath,
    readAt: new Date("2026-12-23T10:00:00Z"),
    pages: 12,
    problem: "scan",
    incomplete: null,
  };
  const get = async () => {
    const reply = await GET(new NextRequest("http://x/"), routeParams);
    return (await reply.json()).data;
  };

  beforeEach(() => vi.clearAllMocks());

  it("says in words why the stored PDF holds no text, once the search has read it", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({ ...stored, text: scan });
    expect((await get()).text).toEqual({
      pages: 12,
      problem: "The PDF is a scan: its pages are pictures, without text that could be searched.",
      incomplete: null,
    });
    mockPrisma.source.findFirst.mockResolvedValue({ ...stored, text: { ...scan, problem: null } });
    expect((await get()).text).toEqual({ pages: 12, problem: null, incomplete: null });
  });

  it("says nothing of a text that is not read yet, or was read from the file before this one", async () => {
    mockPrisma.source.findFirst.mockResolvedValue({ ...stored, text: null });
    expect((await get()).text).toBeNull();
    // A new PDF took the scan's place after it was read
    mockPrisma.source.findFirst.mockResolvedValue({
      ...stored,
      text: scan,
      metadataExtension: {
        pdfRetrieval: { status: "uploaded", attemptedAt: "2026-12-23T11:00:00Z" },
      },
    });
    expect((await get()).text).toBeNull();
  });
});
