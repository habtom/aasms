import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = vi.hoisted(() => ({ source: { update: vi.fn() } }));
const mockStore = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  initializeBucket: vi.fn(),
  generateStoragePath: (studyId: string, sourceId: string, ext: string) =>
    `studies/${studyId}/sources/${sourceId}${ext}`,
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/file-store", () => mockStore);

import {
  askForPage,
  dateForForm,
  forTheForm,
  pageRecordOf,
  PageError,
  storePage,
  takePage,
  type PageAnswer,
} from "./read";

const source = { id: "source-1", studyId: "study-1", metadataExtension: { title: "A page" } };

const page = (over: Partial<PageAnswer> = {}): PageAnswer => ({
  read: true,
  asked: "https://blog.example.org/notes",
  kind: "page",
  url: "https://blog.example.org/notes",
  title: "Hybrid Planning Notes",
  authors: ["Ada Example"],
  published: "2025-03-14",
  site: "The Example Blog",
  description: "Notes from a team that tried it.",
  doi: "",
  keywords: ["planning"],
  language: "en",
  found: { title: "the tags for social sites", authors: "the tags for social sites" },
  text: "For six months we ran a planner.",
  html: "<p>For six months we ran a planner.</p>",
  words: 420,
  thin: false,
  record_only: false,
  whole_page: false,
  pdf: null,
  notes: [],
  ...over,
});

/** The python service answers these, in this order. */
const answers = (...replies: Response[]) => {
  const fetchMock = vi.fn();
  for (const reply of replies) fetchMock.mockResolvedValueOnce(reply);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const uploads = () =>
  mockStore.uploadFile.mock.calls.map(([path, content, meta]) => ({
    path,
    content: content.toString(),
    type: meta["Content-Type"],
  }));
const written = (call = 0) => mockPrisma.source.update.mock.calls[call][0].data;

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.source.update.mockResolvedValue({});
});

describe("asking the python service for a page", () => {
  it("sends the address and hands back what was read", async () => {
    const fetchMock = answers(json(page()));
    const read = await askForPage("https://blog.example.org/notes");
    expect(read.title).toBe("Hybrid Planning Notes");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/scrape-url$/);
    expect(JSON.parse(init.body)).toEqual({ url: "https://blog.example.org/notes" });
  });

  it("says so when the python service does not answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(askForPage("https://x.example.org")).rejects.toThrow(
      "The python service does not answer, so the page could not be read.",
    );
    answers(new Response("", { status: 500 }));
    const failed = await askForPage("https://x.example.org").catch((e) => e);
    expect(failed).toBeInstanceOf(PageError);
    expect(failed.status).toBe(502);
  });
});

describe("what the form is told of a page", () => {
  it("gets the facts in the names of its fields, and not the text", () => {
    const told = forTheForm(page({ published: "2025", notes: ["A note"] }));
    expect(told).toMatchObject({
      read: true,
      kind: "page",
      title: "Hybrid Planning Notes",
      authors: ["Ada Example"],
      publicationDate: "2025-01-01",
      venue: "The Example Blog",
      abstract: "Notes from a team that tried it.",
      keywords: ["planning"],
      words: 420,
      thin: false,
      notes: ["A note"],
    });
    expect(told).not.toHaveProperty("text");
    expect(told).not.toHaveProperty("html");
  });

  it("gets the reason when the page was not read", () => {
    const refused = { ...page(), read: false, reason: "The site asks programs not to read it." };
    expect(forTheForm(refused)).toEqual({
      read: false,
      reason: "The site asks programs not to read it.",
    });
  });

  it.each([
    ["2025-03-14", "2025-03-14"],
    ["2025-03", "2025-03-01"],
    ["2025", "2025-01-01"],
    ["", ""],
    ["March 2025", ""],
  ])("writes the date %s for the date field as %s", (published, field) => {
    expect(dateForForm(published)).toBe(field);
  });
});

describe("keeping the text of a page", () => {
  it("stores the page as HTML to show and as text to read, and notes how it came", async () => {
    const path = await storePage(
      source,
      { text: "The text.", html: "<p>The text.</p>" },
      { by: "tool", url: "https://blog.example.org/notes", words: 2 },
    );
    expect(path).toBe("studies/study-1/sources/source-1.html");
    expect(uploads()).toEqual([
      {
        path: "studies/study-1/sources/source-1.html",
        content: "<p>The text.</p>",
        type: "text/html",
      },
      { path: "studies/study-1/sources/source-1.txt", content: "The text.", type: "text/plain" },
    ]);
    const data = written();
    expect(data.storagePath).toBe(path);
    // What was known of the source stays
    expect(data.metadataExtension.title).toBe("A page");
    expect(data.metadataExtension.pageText).toMatchObject({
      by: "tool",
      url: "https://blog.example.org/notes",
      words: 2,
    });
    expect(pageRecordOf({ metadataExtension: data.metadataExtension })?.readAt).toMatch(/^20\d\d-/);
  });

  it("stores the text alone when there is no HTML", async () => {
    const path = await storePage(
      source,
      { text: "The text." },
      { by: "extension", url: null, words: 2 },
    );
    expect(path).toBe("studies/study-1/sources/source-1.txt");
    expect(uploads().map((file) => file.path)).toEqual([path]);
  });
});

describe("reading the page of a source", () => {
  it("stores the text of a page", async () => {
    answers(json(page()));
    const taken = await takePage(source, "https://blog.example.org/notes");
    expect(taken.status).toBe("page");
    expect(taken.message).toBe("The text of the page was stored (420 words).");
    expect(taken.text).toBe("For six months we ran a planner.");
    expect(written().storagePath).toBe("studies/study-1/sources/source-1.html");
    expect(written().metadataExtension.pageText.by).toBe("tool");
  });

  it("says when the text is all the page shows", async () => {
    answers(json(page({ whole_page: true, words: 1 })));
    const taken = await takePage(source, "https://blog.example.org/notes");
    expect(taken.message).toBe(
      "The text of the page was stored (1 word). No main part could be told from the rest, so this is all the page shows.",
    );
  });

  it("stores the PDF that the page names, and the source is a PDF from then on", async () => {
    const pdf = new Response(Buffer.from("%PDF-1.7 ..."), {
      status: 200,
      headers: { "content-type": "application/pdf" },
    });
    const fetchMock = answers(
      json(
        page({
          kind: "pdf",
          text: "",
          html: "",
          words: 0,
          pdf: { address: "https://repository.example.org/notes.pdf", pages: 12, bytes: 999 },
        }),
      ),
      pdf,
    );
    const taken = await takePage(source, "https://blog.example.org/report/notes");
    expect(taken.status).toBe("pdf");
    expect(taken.message).toBe(
      "Its PDF was stored (12 pages), from https://repository.example.org/notes.pdf.",
    );
    expect(taken.pdf?.toString()).toContain("%PDF-1.7");
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/scrape-url\/pdf$/);
    expect(uploads()).toEqual([
      expect.objectContaining({
        path: "studies/study-1/sources/source-1.pdf",
        type: "application/pdf",
      }),
    ]);
    expect(written(0)).toMatchObject({ hasPdf: true, needsPdf: false });
    expect(written(0).metadataExtension.pdfRetrieval).toMatchObject({
      status: "retrieved",
      provider: "own-page",
      url: "https://repository.example.org/notes.pdf",
    });
    expect(written(1)).toEqual({ type: "PDF" });
  });

  it("stores nothing of a page that was not read, and says why", async () => {
    answers(json({ ...page(), read: false, reason: "ACM does not let programs read its site." }));
    const taken = await takePage(source, "https://dl.acm.org/doi/10.1145/1.2");
    expect(taken).toEqual({
      status: "none",
      message: "ACM does not let programs read its site.",
      notes: [],
    });
    expect(mockStore.uploadFile).not.toHaveBeenCalled();
    expect(mockPrisma.source.update).not.toHaveBeenCalled();
  });

  it("stores nothing of a page with hardly any text", async () => {
    const note = "A program finds only 4 words of text on this page.";
    answers(json(page({ thin: true, words: 4, text: "Please sign in first.", notes: [note] })));
    const taken = await takePage(source, "https://app.example.org/p/1");
    expect(taken.status).toBe("none");
    expect(taken.message).toBe(note);
    expect(mockStore.uploadFile).not.toHaveBeenCalled();
  });

  it("stores nothing of a page that describes a paper and is not the paper", async () => {
    const note = "This page describes a paper and is not the paper itself.";
    answers(json(page({ record_only: true, words: 180, notes: [note] })));
    const taken = await takePage(source, "https://repo.example.org/items/42");
    expect(taken.status).toBe("none");
    expect(taken.message).toBe(note);
    expect(mockStore.uploadFile).not.toHaveBeenCalled();
  });

  it("says so when the PDF cannot be had a second time", async () => {
    answers(
      json(
        page({
          kind: "pdf",
          text: "",
          pdf: { address: "https://x.example.org/a.pdf", pages: 2, bytes: 9 },
        }),
      ),
      json({ reason: "gone" }, 404),
    );
    const taken = await takePage(source, "https://x.example.org/a.pdf");
    expect(taken.status).toBe("none");
    expect(taken.message).toMatch(/could not be fetched a second time/);
    expect(mockStore.uploadFile).not.toHaveBeenCalled();
  });
});
