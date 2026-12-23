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

import { cameFrom, findAndStorePdf, providerName, type PaperToFind } from "./find";

const paper: PaperToFind = {
  id: "source-1",
  studyId: "study-1",
  title: "Cooperative Perception for CAVs",
  authors: ["Doe, J."],
  doi: "10.1145/3597503",
  originalUrl: null,
  storagePath: null,
  hasPdf: false,
  publicationDate: new Date("2024-03-01"),
  metadataExtension: { database_source: "SCOPUS" },
};

const answers = (response: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
const written = () => mockPrisma.source.update.mock.calls[0][0];

describe("looking for the PDF of a paper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockPrisma.source.update.mockResolvedValue({});
  });

  it("stores what is found, with where it came from", async () => {
    const fetchMock = answers(
      new Response("%PDF-1.7", {
        headers: {
          "X-Pdf-Provider": "unpaywall",
          "X-Pdf-Source-Url": "https://repo.example.org/oa.pdf",
          "X-Pdf-License": "cc-by",
        },
      }),
    );

    expect(await findAndStorePdf(paper)).toEqual({
      status: "found",
      message: "From Unpaywall (cc-by)",
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      doi: "10.1145/3597503",
      title: "Cooperative Perception for CAVs",
      authors: ["Doe, J."],
      year: 2024,
      url: null,
    });
    const path = "studies/study-1/sources/source-1.pdf";
    expect(mockStore.uploadFile).toHaveBeenCalledWith(path, expect.any(Buffer), expect.anything());
    expect(written()).toMatchObject({
      where: { id: "source-1" },
      data: {
        storagePath: path,
        hasPdf: true,
        needsPdf: false,
        metadataExtension: {
          // What was known before stays
          database_source: "SCOPUS",
          pdfRetrieval: {
            status: "retrieved",
            provider: "unpaywall",
            url: "https://repo.example.org/oa.pdf",
            license: "cc-by",
            attemptedAt: expect.any(String),
          },
        },
      },
    });
  });

  it("notes why there is none, and where a person can get it", async () => {
    const reason = "Free to read at ACM, which does not let programs download it.";
    const open_access_urls = ["https://dl.acm.org/doi/pdf/10.1145/3597503"];
    answers(
      Response.json(
        { reason, providers_tried: ["openalex"], open_access_urls, later: false },
        { status: 404 },
      ),
    );

    expect(await findAndStorePdf(paper)).toEqual({ status: "none", message: reason });
    expect(mockStore.uploadFile).not.toHaveBeenCalled();
    const record = written().data.metadataExtension.pdfRetrieval;
    expect(record).toEqual({
      status: "not_found",
      reason,
      providersTried: ["openalex"],
      openAccessUrls: open_access_urls,
      attemptedAt: expect.any(String),
    });
  });

  it("notes that it is worth asking again", async () => {
    answers(Response.json({ reason: "arXiv is busy.", later: true }, { status: 404 }));
    await findAndStorePdf(paper);
    expect(written().data.metadataExtension.pdfRetrieval).toMatchObject({ later: true });
  });

  it("writes nothing about the paper when the search itself fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("no connection")));
    expect(await findAndStorePdf(paper)).toEqual({
      status: "failed",
      message: "The python service does not answer.",
    });
    answers(new Response("boom", { status: 500 }));
    expect(await findAndStorePdf(paper)).toEqual({
      status: "failed",
      message: "The search failed (500): boom",
    });
    expect(mockPrisma.source.update).not.toHaveBeenCalled();
  });

  it("does not look for a PDF that is there", async () => {
    const fetchMock = answers(new Response());
    await findAndStorePdf({ ...paper, hasPdf: true, storagePath: "x.pdf" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the services as people do", () => {
    expect(providerName("semantic-scholar")).toBe("Semantic Scholar");
    expect(providerName("something-new")).toBe("something-new");
  });
});

describe("where the text of a paper came from", () => {
  const page = { hasPdf: false, storagePath: "studies/s/sources/p.html" };
  const record = (by: string) => ({ pageText: { by, url: null, readAt: "2026-12-23", words: 9 } });

  it.each([
    [{ hasPdf: false, storagePath: null }, null],
    [page, "Web page"],
    [{ ...page, metadataExtension: record("tool") }, "Web page, read by the tool"],
    [{ ...page, metadataExtension: record("extension") }, "Web page, read in a browser"],
    [{ hasPdf: true, storagePath: "studies/s/sources/p.pdf" }, "Uploaded"],
    [
      {
        hasPdf: true,
        storagePath: "studies/s/sources/p.pdf",
        metadataExtension: { pdfRetrieval: { status: "retrieved", provider: "own-page" } },
      },
      "the paper's own page",
    ],
  ])("%j: %s", (source, from) => {
    expect(cameFrom(source)).toBe(from);
  });
});
