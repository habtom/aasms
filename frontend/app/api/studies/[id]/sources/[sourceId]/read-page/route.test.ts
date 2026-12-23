// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), takePage: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { source: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/services/pages/read", async (original) => ({
  ...(await original<typeof import("@/lib/services/pages/read")>()),
  takePage: mocks.takePage,
}));

import { PageError } from "@/lib/services/pages/read";
import { POST } from "./route";

const read = () =>
  POST(new NextRequest("http://localhost:3000/x", { method: "POST" }), {
    params: Promise.resolve({ id: "study", sourceId: "page" }),
  });

const webPage = {
  id: "page",
  studyId: "study",
  originalUrl: "https://blog.example.org/notes",
  storagePath: null,
  hasPdf: false,
  metadataExtension: null,
};

describe("POST .../sources/[sourceId]/read-page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.findFirst.mockResolvedValue(webPage);
  });

  it("reads the page of a source that has no text yet", async () => {
    mocks.takePage.mockResolvedValue({
      status: "page",
      message: "The text of the page was stored (420 words).",
      notes: [],
      text: "the text, which stays on the server",
    });
    const response = await read();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "page",
      message: "The text of the page was stored (420 words).",
      notes: [],
    });
    expect(mocks.takePage).toHaveBeenCalledWith(webPage, "https://blog.example.org/notes");
    expect(mocks.findFirst.mock.calls[0][0].where).toEqual({ id: "page", studyId: "study" });
  });

  it("answers with the reason when the page gives nothing", async () => {
    mocks.takePage.mockResolvedValue({
      status: "none",
      message: "No page there (404).",
      notes: [],
    });
    expect(await (await read()).json()).toEqual({
      status: "none",
      message: "No page there (404).",
      notes: [],
    });
  });

  it.each([
    ["a stored page", { storagePath: "studies/study/sources/page.html" }],
    ["a stored text", { storagePath: "studies/study/sources/page.txt" }],
    ["a PDF", { storagePath: "studies/study/sources/page.pdf", hasPdf: true }],
  ])("leaves a source with %s as it is", async (_what, has) => {
    mocks.findFirst.mockResolvedValue({ ...webPage, ...has });
    const response = await read();
    expect(response.status).toBe(409);
    expect(mocks.takePage).not.toHaveBeenCalled();
  });

  it("needs an address to read", async () => {
    mocks.findFirst.mockResolvedValue({ ...webPage, originalUrl: null });
    const response = await read();
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/no address to read/);
  });

  it("knows no source of that name in the study", async () => {
    mocks.findFirst.mockResolvedValue(null);
    expect((await read()).status).toBe(404);
  });

  it("says so when the python service does not answer", async () => {
    mocks.takePage.mockRejectedValue(new PageError("The python service does not answer."));
    const response = await read();
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe("The python service does not answer.");
  });
});
