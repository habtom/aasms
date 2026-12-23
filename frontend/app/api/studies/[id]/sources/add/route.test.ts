// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  takePage: vi.fn(),
  storePage: vi.fn(),
  uploadFile: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    study: { findUnique: mocks.findUnique },
    source: { create: mocks.create, update: mocks.update },
  },
}));
vi.mock("@/lib/file-store", () => ({
  uploadFile: mocks.uploadFile,
  initializeBucket: vi.fn(),
  generateStoragePath: (studyId: string, name: string, ext: string) => `${studyId}/${name}${ext}`,
}));
vi.mock("@/lib/services/pages/read", async (original) => ({
  ...(await original<typeof import("@/lib/services/pages/read")>()),
  takePage: mocks.takePage,
  storePage: mocks.storePage,
}));

import { PageError } from "@/lib/services/pages/read";
import { POST } from "./route";

const page = {
  sourceType: "url",
  url: "https://blog.example.org/notes",
  title: "Hybrid Planning Notes",
  sourceCategory: "GREY",
  // As the form asks, when "Store the text of the page" is ticked
  readPage: true,
};

function add(metadata: Record<string, unknown>) {
  const form = new FormData();
  form.append("metadata", JSON.stringify(metadata));
  return POST(new NextRequest("http://localhost:3000/x", { method: "POST", body: form }), {
    params: Promise.resolve({ id: "study" }),
  });
}

/** The python service reads these metadata from a text or a PDF. */
const parses = (parsed: unknown = { title: "As a model read it" }) => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(parsed)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const updates = () => mocks.update.mock.calls.map(([call]) => call.data);

describe("POST .../sources/add for an address", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.findUnique.mockResolvedValue({ id: "study" });
    mocks.create.mockImplementation(async ({ data }) => ({ id: "new", ...data }));
    mocks.update.mockImplementation(async ({ data }) => ({ id: "new", ...data }));
  });

  it("reads the page itself and stores its text", async () => {
    mocks.takePage.mockResolvedValue({
      status: "page",
      message: "The text of the page was stored (420 words).",
      notes: [],
      text: "The text of the page.",
    });
    const fetchMock = parses();
    const response = await add(page);
    expect(response.status).toBe(201);
    const answer = await response.json();
    expect(answer.message).toBe("Source added. The text of the page was stored (420 words).");
    expect(answer.page).toEqual({ status: "page", notes: [] });

    expect(mocks.create.mock.calls[0][0].data).toMatchObject({
      type: "BLOG_POST",
      hasPdf: false,
      originalUrl: "https://blog.example.org/notes",
      status: "PENDING_METADATA",
    });
    expect(mocks.takePage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "new", studyId: "study" }),
      "https://blog.example.org/notes",
    );
    // A model reads the metadata from the stored text, for the person to compare
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/parse-text$/);
    expect(JSON.parse(init.body).text).toBe("The text of the page.");
    expect(updates().at(-1)).toMatchObject({
      metadataParsed: { title: "As a model read it" },
      status: "PENDING_METADATA",
    });
  });

  it("stores the PDF when the address gives one", async () => {
    mocks.takePage.mockResolvedValue({
      status: "pdf",
      message: "Its PDF was stored (12 pages), from https://repository.example.org/notes.pdf.",
      notes: [],
      pdf: Buffer.from("%PDF-1.7"),
    });
    const fetchMock = parses();
    const answer = await (await add(page)).json();
    expect(answer.page.status).toBe("pdf");
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/parse-pdf\?include_content=false$/);
  });

  it("adds the source without its text when the page may not be read, and says why", async () => {
    mocks.takePage.mockResolvedValue({
      status: "none",
      message: "blog.example.org asks programs not to read this page (its robots.txt).",
      notes: [],
    });
    const fetchMock = parses();
    const response = await add(page);
    expect(response.status).toBe(201);
    const answer = await response.json();
    expect(answer.message).toBe(
      "Source added without the text of its page. blog.example.org asks programs not to read this page (its robots.txt).",
    );
    expect(answer.page).toEqual({ status: "none", notes: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("adds the source all the same when the python service does not answer", async () => {
    mocks.takePage.mockRejectedValue(new PageError("The python service does not answer."));
    parses();
    const response = await add(page);
    expect(response.status).toBe(201);
    expect((await response.json()).message).toMatch(/without the text of its page/);
  });

  it.each([[false], [undefined]])(
    "reads the page only when asked to (readPage %s)",
    async (readPage) => {
      parses();
      const response = await add({ ...page, readPage });
      expect(response.status).toBe(201);
      expect((await response.json()).message).toBe("Source added");
      expect(mocks.takePage).not.toHaveBeenCalled();
    },
  );

  it("takes the text that the extension read in the browser, and reads nothing itself", async () => {
    const fetchMock = parses();
    const response = await add({
      ...page,
      textContent: "Two words",
      content: "<p>Two words</p>",
    });
    expect(response.status).toBe(201);
    expect(mocks.takePage).not.toHaveBeenCalled();
    expect(mocks.storePage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "new", studyId: "study" }),
      { text: "Two words", html: "<p>Two words</p>" },
      { by: "extension", url: "https://blog.example.org/notes", words: 2 },
    );
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/parse-text$/);
  });

  it("wants an address for a source of that kind", async () => {
    const response = await add({ ...page, url: undefined });
    expect(response.status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
