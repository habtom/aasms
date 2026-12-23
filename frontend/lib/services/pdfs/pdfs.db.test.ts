// @vitest-environment node
/**
 * The PDFs of a study on a real database: what is missing, the search for free copies, and
 * uploads matched with their papers. Only when TEST_DATABASE_URL is set.
 */
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { missesPdf } from "@/lib/source-groups";

const url = process.env.TEST_DATABASE_URL;
const PDF = "%PDF-1.7 a paper";

describe.skipIf(!url)("the PDFs of a study", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let pdfOverview: (typeof import("./overview"))["pdfOverview"];
  let missingAsCsv: (typeof import("./overview"))["missingAsCsv"];
  let startPdfSearch: (typeof import("./search"))["startPdfSearch"];
  let matchPdf: (typeof import("./match"))["matchPdf"];
  let upload: (typeof import("@/app/api/studies/[id]/sources/[sourceId]/upload-pdf/route"))["POST"];
  let known: (typeof import("@/app/api/studies/[id]/sources/check-duplicate/route"))["POST"];
  let exported: (typeof import("@/app/api/studies/[id]/sources/export/route"))["GET"];
  let liveRuns: (typeof import("@/app/api/studies/[id]/runs/live/route"))["GET"];
  const folder = mkdtempSync(join(tmpdir(), "pdfs-"));
  let studyId: string;
  /** What the python service answers to each path */
  let service: Record<string, (body: never) => Response | Promise<Response>>;
  let asked: string[];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.FILE_STORE_DIR = folder;
    ({ prisma } = await import("@/lib/db"));
    ({ pdfOverview, missingAsCsv } = await import("./overview"));
    ({ startPdfSearch } = await import("./search"));
    ({ matchPdf } = await import("./match"));
    ({ POST: upload } = await import("@/app/api/studies/[id]/sources/[sourceId]/upload-pdf/route"));
    ({ POST: known } = await import("@/app/api/studies/[id]/sources/check-duplicate/route"));
    ({ GET: exported } = await import("@/app/api/studies/[id]/sources/export/route"));
    ({ GET: liveRuns } = await import("@/app/api/studies/[id]/runs/live/route"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (address: string, init?: RequestInit) => {
        const path = new URL(address).pathname;
        asked.push(path);
        const body = init?.body;
        const answer = service[path];
        if (!answer) throw new Error("nobody there");
        return answer((typeof body === "string" ? JSON.parse(body) : body) as never);
      }),
    );
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    rmSync(folder, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  const add = (title: string, more: Partial<Prisma.SourceUncheckedCreateInput> = {}) =>
    prisma.source.create({
      data: {
        studyId,
        type: "PDF",
        sourceCategory: "FORMAL",
        title,
        authors: ["Lovelace, Ada", "Hopper, Grace"],
        status: "PENDING",
        needsPdf: true,
        screeningVerdict: "INCLUDE",
        ...more,
      },
    });

  beforeEach(async () => {
    const study = await prisma.study.create({ data: { title: "PDFs", description: "" } });
    studyId = study.id;
    asked = [];
    service = { "/health": () => Response.json({ status: "healthy" }) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("lists what is missing, where to get it, and where the rest came from", async () => {
    await add("Kept, at IEEE", { doi: "10.1109/X.1", publicationDate: new Date("2024-01-01") });
    await add("Included, at ACM", { doi: "10.1145/1.2", status: "INCLUDED", needsPdf: false });
    await add("Not decided", { status: "NEEDS_REVIEW", needsPdf: false, screeningVerdict: null });
    await add("Excluded", { status: "EXCLUDED", finalDecision: "EXCLUDE" });
    await add("A web page", { type: "WEBPAGE", status: "INCLUDED" });
    const stored = { needsPdf: false, hasPdf: true, storagePath: "x.pdf" };
    const from = (pdfRetrieval: object) => ({ ...stored, metadataExtension: { pdfRetrieval } });
    await add("From arXiv", from({ status: "retrieved", provider: "arxiv" }));
    await add("From the search of September", from({ status: "retrieved", provider: "arxiv-id" }));
    await add("By hand", from({ status: "uploaded" }));

    const overview = (await pdfOverview(studyId))!;
    expect(overview.wanted).toBe(5);
    expect(overview.there).toEqual([
      { from: "arXiv", papers: 2 },
      { from: "Uploaded", papers: 1 },
    ]);
    expect(overview.missing.map((p) => [p.title, p.stage, p.place.name, p.place.free])).toEqual([
      ["Kept, at IEEE", "kept", "IEEE Xplore", false],
      ["Included, at ACM", "included", "ACM Digital Library", true],
      ["Not decided", "waiting", "Google Scholar", false],
    ]);
    expect(overview.missing[0]).toMatchObject({
      authors: "Lovelace, Hopper",
      year: 2024,
      search: null,
    });

    // The Sources page counts the same papers
    const sources = await prisma.source.findMany({ where: { studyId } });
    const needed = overview.missing.filter((p) => p.stage !== "waiting");
    expect(sources.filter(missesPdf).map((s) => s.id)).toEqual(needed.map((p) => p.id));

    const table = missingAsCsv(overview.missing).split("\r\n");
    expect(table).toHaveLength(5);
    expect(table[1]).toContain('"https://doi.org/10.1109/x.1"');

    const query = new NextRequest("http://x/export?format=ris&filter=missing_pdf");
    const ris = await exported(query, { params: Promise.resolve({ id: studyId }) });
    // For a reference manager only those that are needed
    expect((await ris.text()).match(/^TI /gm)).toHaveLength(2);
  });

  it("looks for the papers that passed, once each, and goes on in the server", async () => {
    const free = await add("Free");
    const closed = await add("Closed");
    const busy = await add("Busy");
    const waiting = await add("Not decided", { status: "ANALYZING_INCLUSION" });
    let answerNow = () => {};
    const looked = new Promise<void>((resolve) => (answerNow = resolve));
    service["/api/retrieve-pdf"] = async ({ title }: { title: string }) => {
      await looked;
      return title === "Free"
        ? new Response(PDF, { headers: { "X-Pdf-Provider": "openalex" } })
        : Response.json({ reason: `None of ${title}`, later: title === "Busy" }, { status: 404 });
    };

    const first = await startPdfSearch(studyId, {});
    expect(first.papers).toBe(3);
    expect((await pdfOverview(studyId))!.running).toBe(true);
    await expect(startPdfSearch(studyId, {})).rejects.toThrow(/running already/);
    answerNow();
    await first.done;

    const after = (await pdfOverview(studyId))!;
    expect(after.running).toBe(false);
    expect(after.there).toEqual([{ from: "OpenAlex", papers: 1 }]);
    expect(after.ready).toBe(1);
    expect(after.missing.map((p) => p.search?.reason ?? null)).toEqual([
      "None of Closed",
      "None of Busy",
      null,
    ]);
    expect(await prisma.source.findUnique({ where: { id: free.id } })).toMatchObject({
      hasPdf: true,
      needsPdf: false,
    });

    // The next one asks again only where a service gave no answer
    const next = async (search: Parameters<typeof startPdfSearch>[1]) => {
      const { papers, done } = await startPdfSearch(studyId, search);
      await done;
      return papers;
    };
    expect(await next({})).toBe(1);
    expect(await next({ again: true })).toBe(2);
    expect(await next({ waiting: true })).toBe(2);
    expect(await next({ sourceIds: [closed.id, waiting.id], again: true })).toBe(1);
    expect(await next({ sourceIds: [] })).toBe(0);
    expect(busy.id).not.toBe(free.id);
  });

  it("gives up when the search itself does not work, and says when nobody is there", async () => {
    for (let i = 0; i < 12; i++) await add(`Paper ${i}`);
    service["/api/retrieve-pdf"] = () => new Response("broken", { status: 500 });
    const { done } = await startPdfSearch(studyId, {});
    await done;
    expect(asked.filter((path) => path === "/api/retrieve-pdf").length).toBeLessThan(12);
    // Nothing is said about the papers, which are looked for the next time, but the page is told
    expect((await pdfOverview(studyId))!.missing.every((p) => p.search === null)).toBe(true);
    const live = async () => {
      const response = await liveRuns(new NextRequest("http://x/runs/live"), {
        params: Promise.resolve({ id: studyId }),
      });
      return (await response.json()).stopped;
    };
    expect(await live()).toEqual([
      expect.objectContaining({ kind: "pdfs", judged: 0, total: 12, problem: expect.any(String) }),
    ]);
    // Until the next search gets on
    service["/api/retrieve-pdf"] = () => Response.json({ reason: "None" }, { status: 404 });
    await (
      await startPdfSearch(studyId, {})
    ).done;
    expect(await live()).toEqual([]);

    service = {};
    await expect(startPdfSearch(studyId, { again: true })).rejects.toThrow(/does not answer/);
  });

  const match = (more: object) => (form: FormData) => {
    void form;
    return Response.json({
      ...{ paper_id: null, by: null, sure: false, note: null, heading: "Another Heading" },
      ...{ pages: 9, has_text: true },
      ...more,
    });
  };

  it("matches a PDF with a paper of the study", async () => {
    const paper = await add("Plans", { doi: "10.1109/x.1" });
    const out = await add("Out", { status: "EXCLUDED", finalDecision: "EXCLUDE" });
    let list: unknown;
    service["/api/match-pdf"] = ((form: FormData) => {
      void (form.get("papers") as Blob).text().then((text) => (list = JSON.parse(text)));
      return match({ paper_id: paper.id, by: "doi", sure: true })(form);
    }) as never;

    expect(await matchPdf(studyId, new Blob([PDF]), "1.pdf")).toEqual({
      paper: {
        id: paper.id,
        title: "Plans",
        hasPdf: false,
        withoutText: false,
        excluded: false,
      },
      by: "doi",
      sure: true,
      note: null,
      heading: "Another Heading",
    });
    expect(list).toEqual(
      expect.arrayContaining([{ id: paper.id, title: "Plans", doi: "10.1109/x.1" }]),
    );
    service["/api/match-pdf"] = match({ paper_id: out.id, by: "title" }) as never;
    expect((await matchPdf(studyId, new Blob([PDF]), "1.pdf")).paper?.excluded).toBe(true);

    // The PDF it has is a scan: a copy with text is what the paper waits for
    const { storePdf } = await import("./store");
    const { noteNoText } = await import("@/lib/services/texts/read");
    await storePdf(paper, Buffer.from(PDF), { status: "uploaded" });
    service["/api/match-pdf"] = match({ paper_id: paper.id, by: "doi", sure: true }) as never;
    const again = async () => (await matchPdf(studyId, new Blob([PDF]), "1.pdf")).paper;
    expect(await again()).toMatchObject({ hasPdf: true, withoutText: false });
    await noteNoText(paper.id, "scan", new Date());
    expect(await again()).toMatchObject({ hasPdf: true, withoutText: true });
    service["/api/match-pdf"] = () =>
      Response.json({ detail: "The PDF is locked with a password." }, { status: 400 });
    await expect(matchPdf(studyId, new Blob([PDF]), "1.pdf")).rejects.toThrow(/locked/);
  });

  const send = async (sourceId: string, query = "", content = PDF) => {
    const form = new FormData();
    form.append("file", new Blob([content], { type: "application/pdf" }), "Über Pläne.pdf");
    const request = new NextRequest(`http://x/upload-pdf${query}`, { method: "POST", body: form });
    const params = Promise.resolve({ id: studyId, sourceId });
    const response = await upload(request, { params });
    return { status: response.status, body: await response.json() };
  };

  it("asks before it stores the PDF of another paper", async () => {
    const paper = await add("Plans", { metadataExtension: { database_source: "IEEE" } });
    service["/api/match-pdf"] = match({}) as never;
    const refused = await send(paper.id, "?screen=0");
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ doubt: true });
    expect(refused.body.error).toMatch(/does not look like the paper.*“Another Heading”/);
    expect((await pdfOverview(studyId))!.missing).toHaveLength(1);

    // Somebody has looked: it is stored without another check
    asked = [];
    const stored = await send(paper.id, "?screen=0&sure=1");
    expect(stored).toEqual({ status: 200, body: { stored: true, outcome: null } });
    expect(asked).toEqual([]);
    const source = await prisma.source.findUniqueOrThrow({ where: { id: paper.id } });
    expect(source).toMatchObject({
      hasPdf: true,
      needsPdf: false,
      status: "PENDING",
      metadataExtension: { database_source: "IEEE", pdfRetrieval: { status: "uploaded" } },
    });
  });

  it("stores the right PDF, a scan, and one it cannot check, but no broken file", async () => {
    const paper = await add("Plans");
    service["/api/match-pdf"] = match({ paper_id: paper.id, by: "similar" }) as never;
    expect((await send(paper.id, "?screen=0")).status).toBe(200);
    service["/api/match-pdf"] = match({ has_text: false }) as never;
    expect((await send(paper.id, "?screen=0")).status).toBe(200);
    service = {};
    expect((await send(paper.id, "?screen=0")).status).toBe(200);

    service["/api/match-pdf"] = () =>
      Response.json({ detail: "The file is damaged." }, { status: 400 });
    expect(await send(paper.id, "?screen=0")).toEqual({
      status: 400,
      body: { error: "The file is damaged." },
    });
    expect((await send(paper.id, "", "<html>Sign in</html>")).body.error).toMatch(/not a PDF/);
  });

  it("knows a paper by its DOI however it is written, or by its title", async () => {
    await add("Neuro-Symbolic Planning: A Survey", { doi: "10.1109/CASE58245.2025.111" });
    await add("Out", { status: "EXCLUDED", finalDecision: "EXCLUDE" });
    const ask = async (page: object) => {
      const request = new NextRequest("http://x/check-duplicate", {
        method: "POST",
        body: JSON.stringify(page),
      });
      return (await known(request, { params: Promise.resolve({ id: studyId }) })).json();
    };
    expect(await ask({ doi: "https://doi.org/10.1109/case58245.2025.111" })).toMatchObject({
      exists: true,
      needsPdf: true,
      excluded: false,
      otherDoi: null,
      source: { title: "Neuro-Symbolic Planning: A Survey", studyTitle: "PDFs" },
    });
    // Another way to write the title and the authors, as on the publisher's page
    const title = "Neuro-symbolic planning – a survey";
    expect(await ask({ title, authors: ["Zhe He"] })).toMatchObject({ exists: true });
    // The preprint has a DOI of its own
    expect(await ask({ title, doi: "10.48550/arXiv.2501.00001" })).toMatchObject({
      exists: true,
      otherDoi: "10.1109/case58245.2025.111",
    });
    expect(await ask({ title: "Planning" })).toEqual({ exists: false });
    expect(await ask({ title: "Out" })).toMatchObject({ excluded: true });
  });
});
