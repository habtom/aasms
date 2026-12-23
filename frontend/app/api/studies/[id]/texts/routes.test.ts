// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({ study: { findUnique: vi.fn() } }));
const mockOverview = vi.hoisted(() => ({ textsOverview: vi.fn() }));
const mockSearch = vi.hoisted(() => ({
  askQuery: vi.fn(),
  searchStudy: vi.fn(),
  passagesOf: vi.fn(),
}));
const mockExport = vi.hoisted(() => ({ searchAsCsv: vi.fn() }));
const mockStart = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/services/texts/overview", () => mockOverview);
vi.mock("@/lib/services/texts/search", () => mockSearch);
vi.mock("@/lib/services/texts/export", () => mockExport);
vi.mock("@/lib/services/texts/run", async (original) => ({
  ...(await original<typeof import("@/lib/services/texts/run")>()),
  startReadingTexts: mockStart,
}));

import { TextsError } from "@/lib/services/texts/run";
import { POST as passages } from "./passages/route";
import { POST as read } from "./read/route";
import { GET as overview } from "./route";
import { GET as search } from "./search/route";

const context = { params: Promise.resolve({ id: "study-1" }) };
const get = (url: string) => new NextRequest(`http://x${url}`);
const post = (body?: unknown) =>
  new NextRequest("http://x/", {
    method: "POST",
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

describe("the routes of the texts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockPrisma.study.findUnique.mockResolvedValue({ id: "study-1" });
    mockSearch.askQuery.mockResolvedValue({
      clauses: [{ not: false, query: "'planner'" }],
      any: "('planner')",
      ignored: ["the"],
    });
  });

  it("say how much of the texts the search can see", async () => {
    mockOverview.textsOverview.mockResolvedValue({ withFile: 3, read: 2, toRead: 1 });
    const reply = await overview(get("/texts"), context);
    expect(await reply.json()).toEqual({ withFile: 3, read: 2, toRead: 1 });
    expect(mockOverview.textsOverview).toHaveBeenCalledWith("study-1");

    mockOverview.textsOverview.mockResolvedValue(null);
    expect((await overview(get("/texts"), context)).status).toBe(404);
    mockOverview.textsOverview.mockRejectedValue(new Error("connection refused"));
    const failed = await overview(get("/texts"), context);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "The state of the texts could not be loaded" });
  });

  it("start the reading, with or without the files that gave no text", async () => {
    mockStart.mockResolvedValue({ papers: 7, done: Promise.resolve() });
    const started = await read(post({}), context);
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ papers: 7 });
    expect(mockStart).toHaveBeenLastCalledWith("study-1", { again: false });
    await read(post({ again: true }), context);
    expect(mockStart).toHaveBeenLastCalledWith("study-1", { again: true });
    // Without a body: what is not read yet
    await read(post(), context);
    expect(mockStart).toHaveBeenLastCalledWith("study-1", { again: false });

    const refused = await read(post({ again: "yes" }), context);
    expect(refused.status).toBe(400);
    expect(mockStart).toHaveBeenCalledTimes(3);
  });

  it("say in the server's words why a reading does not start", async () => {
    mockStart.mockRejectedValue(
      new TextsError("The texts of this study are being read already.", 409),
    );
    const busy = await read(post({}), context);
    expect(busy.status).toBe(409);
    expect(await busy.json()).toEqual({ error: "The texts of this study are being read already." });
    mockStart.mockRejectedValue(new TextsError("The python service does not answer.", 502));
    expect((await read(post({}), context)).status).toBe(502);
    mockStart.mockRejectedValue(new Error("boom"));
    const failed = await read(post({}), context);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "The reading of the texts could not be started" });
  });

  it("search the study for what is left of the query", async () => {
    mockSearch.searchStudy.mockResolvedValue([
      { id: "p1", text: "pdf", pages: 2, inRecord: false },
    ]);
    const reply = await search(get("/search?q=the%20planner"), context);
    expect(await reply.json()).toEqual({
      papers: [{ id: "p1", text: "pdf", pages: 2, inRecord: false }],
      ignored: ["the"],
      marks: true,
    });
    // The query went to the database taken apart
    expect(mockSearch.askQuery).toHaveBeenCalledWith([
      { not: false, any: [{ kind: "word", typed: "the", asked: "the" }] },
      { not: false, any: [{ kind: "word", typed: "planner", asked: "planner" }] },
    ]);
    expect(mockSearch.searchStudy).toHaveBeenCalledWith(
      "study-1",
      expect.objectContaining({ any: "('planner')" }),
    );

    // Nothing left to search for: no papers are named, and none are asked for
    mockSearch.askQuery.mockResolvedValue({ clauses: [], any: null, ignored: ["the"] });
    mockSearch.searchStudy.mockClear();
    const nothing = await search(get("/search?q=the"), context);
    expect(await nothing.json()).toEqual({ papers: null, ignored: ["the"], marks: false });
    expect(mockSearch.searchStudy).not.toHaveBeenCalled();
    expect(await (await search(get("/search"), context)).json()).toMatchObject({ papers: null });
  });

  it("refuse a query that is too long and a study that is not there", async () => {
    const long = await search(get(`/search?q=${"x".repeat(501)}`), context);
    expect(long.status).toBe(400);
    expect(await long.json()).toEqual({ error: "The search is longer than 500 characters." });
    expect(mockSearch.askQuery).not.toHaveBeenCalled();

    mockPrisma.study.findUnique.mockResolvedValue(null);
    expect((await search(get("/search?q=planner"), context)).status).toBe(404);
    expect((await search(get("/search?q=planner&download=1"), context)).status).toBe(404);
    expect(mockSearch.searchStudy).not.toHaveBeenCalled();
    expect(mockExport.searchAsCsv).not.toHaveBeenCalled();
  });

  it("hand out what a search found as a file", async () => {
    mockExport.searchAsCsv.mockResolvedValue('"search","title"\r\n');
    const reply = await search(get("/search?q=planner&download=1"), context);
    expect(reply.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(reply.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="text-search-\d{4}-\d\d-\d\d\.csv"$/,
    );
    expect(await reply.text()).toBe('"search","title"\r\n');
    expect(mockExport.searchAsCsv).toHaveBeenCalledWith("study-1", "planner");

    mockExport.searchAsCsv.mockResolvedValue(null);
    const nothing = await search(get("/search?q=the&download=1"), context);
    expect(nothing.status).toBe(400);
    expect(await nothing.json()).toEqual({ error: "Nothing of this is searched for" });
  });

  it("show where the words stand in the papers that are asked about", async () => {
    mockSearch.passagesOf.mockResolvedValue({ p1: [{ from: "pdf", page: 2, text: "a planner" }] });
    const reply = await passages(post({ q: "the planner", ids: ["p1", "p2"] }), context);
    expect(await reply.json()).toEqual({
      passages: { p1: [{ from: "pdf", page: 2, text: "a planner" }] },
    });
    expect(mockSearch.passagesOf).toHaveBeenCalledWith("study-1", ["p1", "p2"], "('planner')");

    // A query that only excludes has nothing to mark
    mockSearch.askQuery.mockResolvedValue({
      clauses: [{ not: true, query: "'x'" }],
      any: null,
      ignored: [],
    });
    mockSearch.passagesOf.mockClear();
    expect(await (await passages(post({ q: "-x", ids: ["p1"] }), context)).json()).toEqual({
      passages: {},
    });
    expect(mockSearch.passagesOf).not.toHaveBeenCalled();
  });

  it("refuse a request for passages that is not one", async () => {
    const ids = Array.from({ length: 101 }, (_, n) => `p${n}`);
    for (const body of [
      undefined,
      "not json",
      {},
      { q: "planner" },
      { q: "planner", ids },
      { q: 1, ids: [] },
    ]) {
      expect((await passages(post(body), context)).status).toBe(400);
    }
    expect((await passages(post({ q: "x".repeat(501), ids: [] }), context)).status).toBe(400);
    expect(mockSearch.passagesOf).not.toHaveBeenCalled();
  });
});
