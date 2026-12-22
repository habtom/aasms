import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  study: { findUnique: vi.fn() },
  searchProtocolEntry: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  importBatch: { findUnique: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { POST } from "./route";
import { PUT } from "./[entryId]/route";

const request = (method: string, body: object) =>
  new NextRequest("http://localhost:3000/api/studies/study-1/search-protocol", {
    method,
    body: JSON.stringify(body),
  });
const study = { params: Promise.resolve({ id: "study-1" }) };
const entry = { params: Promise.resolve({ id: "study-1", entryId: "entry-1" }) };
const search = {
  database: " Semantic Scholar ",
  searchString: "plan* AND llm",
  dateSearched: "2026-09-08",
};

describe("the log of the searches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.study.findUnique.mockResolvedValue({ id: "study-1" });
    mockPrisma.searchProtocolEntry.findUnique.mockResolvedValue({ studyId: "study-1" });
  });

  it("takes any database, and fields left empty", async () => {
    const answer = await POST(
      request("POST", { ...search, dateRangeFrom: null, totalResults: null, notes: null }),
      study,
    );
    expect(answer.status).toBe(201);
    expect(mockPrisma.searchProtocolEntry.create.mock.calls[0][0].data).toEqual({
      studyId: "study-1",
      database: "Semantic Scholar",
      searchString: "plan* AND llm",
      dateSearched: new Date("2026-09-08"),
      dateRangeFrom: null,
      totalResults: null,
      notes: null,
    });
  });

  it("clears an emptied field and leaves those not sent", async () => {
    const answer = await PUT(request("PUT", { totalResults: null, dateRangeTo: null }), entry);
    expect(answer.status).toBe(200);
    expect(mockPrisma.searchProtocolEntry.update.mock.calls[0][0].data).toEqual({
      totalResults: null,
      dateRangeTo: null,
    });
  });

  it("refuses what is not a date", async () => {
    const answer = await POST(request("POST", { ...search, dateSearched: "last week" }), study);
    expect(answer.status).toBe(400);
    expect((await answer.json()).details[0]).toMatchObject({
      path: ["dateSearched"],
      message: "is not a date",
    });
    expect(mockPrisma.searchProtocolEntry.create).not.toHaveBeenCalled();
  });
});
