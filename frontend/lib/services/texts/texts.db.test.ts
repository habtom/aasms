// @vitest-environment node
/**
 * The texts of a study on a real database: reading them from the stored files, and the
 * search in them. Only when TEST_DATABASE_URL is set.
 */
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("the texts of a study", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let uploadFile: (typeof import("@/lib/file-store"))["uploadFile"];
  let storePdf: (typeof import("@/lib/services/pdfs/store"))["storePdf"];
  let storePage: (typeof import("@/lib/services/pages/read"))["storePage"];
  let textsOverview: (typeof import("./overview"))["textsOverview"];
  let startReadingTexts: (typeof import("./run"))["startReadingTexts"];
  let parseQuery: (typeof import("./query"))["parseQuery"];
  let search: typeof import("./search");
  let transfer: typeof import("@/lib/services/study-transfer/transfer");
  let searchRoute: (typeof import("@/app/api/studies/[id]/texts/search/route"))["GET"];
  let passagesRoute: (typeof import("@/app/api/studies/[id]/texts/passages/route"))["POST"];
  let readRoute: (typeof import("@/app/api/studies/[id]/texts/read/route"))["POST"];
  let overviewRoute: (typeof import("@/app/api/studies/[id]/texts/route"))["GET"];
  let liveRuns: (typeof import("@/app/api/studies/[id]/runs/live/route"))["GET"];
  const folder = mkdtempSync(join(tmpdir(), "texts-"));
  let studyId: string;
  /** What the python service reads in each PDF, by what the file holds */
  let pdfs: Record<string, object | number>;
  let healthy: boolean;
  let asked: string[];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.FILE_STORE_DIR = folder;
    ({ prisma } = await import("@/lib/db"));
    ({ uploadFile } = await import("@/lib/file-store"));
    ({ storePdf } = await import("@/lib/services/pdfs/store"));
    ({ storePage } = await import("@/lib/services/pages/read"));
    ({ textsOverview } = await import("./overview"));
    ({ startReadingTexts } = await import("./run"));
    ({ parseQuery } = await import("./query"));
    search = await import("./search");
    transfer = await import("@/lib/services/study-transfer/transfer");
    ({ GET: searchRoute } = await import("@/app/api/studies/[id]/texts/search/route"));
    ({ POST: passagesRoute } = await import("@/app/api/studies/[id]/texts/passages/route"));
    ({ POST: readRoute } = await import("@/app/api/studies/[id]/texts/read/route"));
    ({ GET: overviewRoute } = await import("@/app/api/studies/[id]/texts/route"));
    ({ GET: liveRuns } = await import("@/app/api/studies/[id]/runs/live/route"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (address: string, init?: RequestInit) => {
        const path = new URL(address).pathname;
        asked.push(path);
        if (path === "/health") {
          if (!healthy) throw new Error("nobody there");
          return Response.json({ status: "healthy" });
        }
        if (path !== "/api/pdf-pages") throw new Error(`nobody at ${path}`);
        const file = (init!.body as FormData).get("file") as Blob;
        const answer = pdfs[await file.text()];
        if (answer === undefined) throw new Error("nobody there");
        if (typeof answer === "number") {
          return Response.json(
            { detail: "The PDF is locked with a password." },
            { status: answer },
          );
        }
        return Response.json({ scan: false, complete: true, pages_in_file: 0, ...answer });
      }),
    );
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    rmSync(folder, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    const study = await prisma.study.create({ data: { title: "Texts", description: "" } });
    studyId = study.id;
    pdfs = {};
    healthy = true;
    asked = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  const add = (title: string, more: Partial<Prisma.SourceUncheckedCreateInput> = {}) =>
    prisma.source.create({
      data: {
        studyId: (more.studyId as string) ?? studyId,
        type: "PDF",
        sourceCategory: "FORMAL",
        title,
        authors: ["Lovelace, Ada"],
        status: "PENDING",
        ...more,
      },
    });

  /** A paper with a stored PDF that reads as these pages. */
  async function withPdf(
    title: string,
    pages: string[] | object | number,
    more: Partial<Prisma.SourceUncheckedCreateInput> = {},
  ) {
    const source = await add(title, more);
    const content = `%PDF ${source.id}`;
    pdfs[content] = Array.isArray(pages) ? { pages, pages_in_file: pages.length } : pages;
    await storePdf(source, Buffer.from(content), { status: "uploaded" });
    return source;
  }

  async function withPage(title: string, text: string) {
    const source = await add(title, { type: "WEBPAGE" });
    await storePage(source, { text, html: `<p>${text}</p>` }, { by: "tool", url: null, words: 3 });
    return source;
  }

  const read = async (input: { again?: boolean } = {}) => {
    const started = await startReadingTexts(studyId, input);
    await started.done;
    return started.papers;
  };

  const found = async (q: string, study = studyId) => {
    const query = await search.askQuery(parseQuery(q));
    const papers = await search.searchStudy(study, query);
    const titles = await prisma.source.findMany({
      where: { id: { in: papers.map((paper) => paper.id) } },
      select: { id: true, title: true },
    });
    return titles.map((paper) => paper.title).sort();
  };

  it("reads every stored PDF and page once, and says what gave no text", async () => {
    const paper = await withPdf("A paper", ["First page about planning.", "", "Third page."]);
    const page = await withPage("A blog post", "Agents plan. ".repeat(900));
    await add("Only a record");
    await withPdf("A scan", { pages: ["", ""], scan: true, pages_in_file: 2 });
    await withPdf("A locked file", 422);
    await withPdf("A book", { pages: ["One.", "Two."], pages_in_file: 9000, complete: false });
    const gone = await add("A lost file", { hasPdf: true, storagePath: "studies/x/gone.pdf" });

    expect(await textsOverview(studyId)).toMatchObject({ withFile: 6, toRead: 6, read: 0 });
    expect(await read()).toBe(6);

    const overview = (await textsOverview(studyId))!;
    expect(overview).toMatchObject({
      withFile: 6,
      read: 3,
      toRead: 0,
      withoutFile: 1,
      running: false,
    });
    expect(overview.withoutText.map((p) => [p.title, p.why])).toEqual([
      ["A locked file", "The PDF is locked with a password."],
      ["A lost file", "The stored file is missing."],
      ["A scan", "The PDF is a scan: its pages are pictures, without text that could be searched."],
    ]);
    expect(overview.incomplete).toEqual([
      {
        id: expect.any(String),
        title: "A book",
        why: "The file is longer than the search keeps: 2 of its 9000 pages were read.",
      },
    ]);

    const kept = await prisma.sourceText.findUniqueOrThrow({
      where: { sourceId: paper.id },
      include: { parts: { orderBy: { page: "asc" } } },
    });
    expect(kept).toMatchObject({ kind: "PDF", pages: 3, characters: 37, problem: null });
    // A page without text is no row, and the others keep their numbers
    expect(kept.parts.map((part) => [part.page, part.text])).toEqual([
      [1, "First page about planning."],
      [3, "Third page."],
    ]);
    const parts = await prisma.sourceTextPage.findMany({
      where: { of: { sourceId: page.id } },
      orderBy: { page: "asc" },
    });
    // A web page has no pages: it is kept in parts that end with a sentence
    expect(parts.length).toBe(2);
    expect(parts.every((part) => part.text.endsWith("plan.") && part.text.length <= 6000)).toBe(
      true,
    );
    expect(parts.map((part) => part.text).join(" ")).toBe("Agents plan. ".repeat(900).trim());

    // Nothing is read twice; what gave no text is tried again only when asked to
    asked = [];
    expect(await read()).toBe(0);
    expect(asked).toEqual([]);
    pdfs[`%PDF ${gone.id}`] = { pages: ["Found again."], pages_in_file: 1 };
    await uploadFile("studies/x/gone.pdf", Buffer.from(`%PDF ${gone.id}`));
    expect(await read({ again: true })).toBe(3);
    expect((await textsOverview(studyId))!.withoutText.map((p) => p.title)).toEqual([
      "A locked file",
      "A scan",
    ]);
  });

  it("reads a PDF again when another one took its place", async () => {
    const paper = await withPdf("A paper", ["The wrong file."]);
    await read();
    expect(await found("wrong")).toEqual(["A paper"]);

    // The same path: only the time tells that the file is another one
    const before = await prisma.source.findUniqueOrThrow({ where: { id: paper.id } });
    pdfs["%PDF the right one"] = {
      pages: ["The right file.", "Its second page."],
      pages_in_file: 2,
    };
    await new Promise((resolve) => setTimeout(resolve, 5));
    await storePdf(before, Buffer.from("%PDF the right one"), { status: "uploaded" });
    expect((await prisma.source.findUniqueOrThrow({ where: { id: paper.id } })).storagePath).toBe(
      before.storagePath,
    );
    expect(await textsOverview(studyId)).toMatchObject({ toRead: 1, read: 0 });
    expect(await read()).toBe(1);
    expect(await found("wrong")).toEqual([]);
    expect(await found("right second")).toEqual(["A paper"]);
    expect(await prisma.sourceTextPage.count({ where: { of: { sourceId: paper.id } } })).toBe(2);
  });

  it("reads one study at a time, and gives up when the service does not answer", async () => {
    for (let n = 0; n < 7; n++) await withPdf(`Paper ${n}`, ["Text."]);
    healthy = false;
    await expect(startReadingTexts(studyId)).rejects.toThrow("The python service does not answer.");
    healthy = true;

    // The service is there, but answers no request for a PDF's pages
    pdfs = {};
    const started = await startReadingTexts(studyId);
    await expect(startReadingTexts(studyId)).rejects.toThrow(/being read already/);
    await started.done;
    const context = { params: Promise.resolve({ id: studyId }) };
    const live = await (await liveRuns(new NextRequest("http://x/live"), context)).json();
    expect(live.runs).toEqual([]);
    expect(live.stopped).toEqual([
      expect.objectContaining({
        kind: "texts",
        problem: "The python service does not answer.",
        judged: 0,
        total: 7,
      }),
    ]);
    // What was not read waits
    expect(await textsOverview(studyId)).toMatchObject({ toRead: 7, read: 0 });
  });

  describe("the search", () => {
    beforeEach(async () => {
      await withPdf(
        "Hybrid planning",
        [
          "We combine a symbolic planner with a language model for long-horizon tasks.",
          "Related work on hierarchical task networks.",
          "The hybrid planner repairs a failed plan. Plans are checked with PDDL and GPT-4.",
        ],
        { abstract: "A neuro-symbolic approach.", keywords: ["task planning"] },
      );
      await withPdf("Reinforcement learning", [
        "An agent learns a policy over a long horizon.",
        "The hybrid approach needs no planner.",
      ]);
      await withPage("A survey post", "A survey of planners and their hierarchies.");
      await add("Only a record", {
        abstract: "We survey hierarchical reinforcement learning for robots.",
        authors: ["Hopper, Grace"],
        venue: "Robotics Letters",
      });
      await read();
    });

    it("finds a word in all its forms, in the texts and in the records", async () => {
      // "planning" and "plans" are forms of one word; a "planner" is another word
      expect(await found("planning")).toEqual(["Hybrid planning"]);
      expect(await found("plans")).toEqual(["Hybrid planning"]);
      expect(await found("planners")).toEqual([
        "A survey post",
        "Hybrid planning",
        "Reinforcement learning",
      ]);
      expect(await found("surveys")).toEqual(["A survey post", "Only a record"]);
      // Authors, venue and keywords are part of the record
      expect(await found("hopper")).toEqual(["Only a record"]);
      expect(await found("letters")).toEqual(["Only a record"]);
      expect(await found("lovelace robots")).toEqual([]);
      expect(await found("Ada")).toHaveLength(3);
    });

    it("wants every word somewhere in the paper, and a phrase in one place", async () => {
      // On different pages of the same paper
      expect(await found("symbolic PDDL")).toEqual(["Hybrid planning"]);
      expect(await found("hybrid planner")).toEqual(["Hybrid planning", "Reinforcement learning"]);
      expect(await found('"hybrid planner"')).toEqual(["Hybrid planning"]);
      expect(await found('"hybrid planners"')).toEqual(["Hybrid planning"]);
      expect(await found('"planner hybrid"')).toEqual([]);
      // In the text and in the record
      expect(await found("PDDL neuro-symbolic")).toEqual(["Hybrid planning"]);
    });

    it("reads OR, a minus and a star", async () => {
      expect(await found("PDDL OR policy")).toEqual(["Hybrid planning", "Reinforcement learning"]);
      expect(await found("hybrid -PDDL")).toEqual(["Reinforcement learning"]);
      expect(await found('hybrid -"task networks"')).toEqual(["Reinforcement learning"]);
      expect(await found("hierarch*")).toEqual([
        "A survey post",
        "Hybrid planning",
        "Only a record",
      ]);
      expect(await found("hierarchy")).toEqual(["A survey post"]);
      expect(await found("plan*")).toEqual([
        "A survey post",
        "Hybrid planning",
        "Reinforcement learning",
      ]);
      expect(await found("planning*")).toEqual([
        "A survey post",
        "Hybrid planning",
        "Reinforcement learning",
      ]);
      expect(await found("-hybrid")).toEqual(["A survey post", "Only a record"]);
      expect(await found("survey OR PDDL -robots")).toEqual(["A survey post", "Hybrid planning"]);
    });

    it("finds a word with a hyphen written either way", async () => {
      expect(await found("long-horizon")).toEqual(["Hybrid planning", "Reinforcement learning"]);
      expect(await found('"long horizon"')).toEqual(["Hybrid planning", "Reinforcement learning"]);
      expect(await found("GPT-4")).toEqual(["Hybrid planning"]);
      expect(await found("horizon long")).toEqual(["Hybrid planning", "Reinforcement learning"]);
      expect(await found('"horizon long"')).toEqual([]);
    });

    it("says what it did not search for, and keeps to its study", async () => {
      const ask = async (q: string, id = studyId) => {
        const request = new NextRequest(`http://x/search?q=${encodeURIComponent(q)}`);
        const reply = await searchRoute(request, { params: Promise.resolve({ id }) });
        return { status: reply.status, ...(await reply.json()) };
      };
      expect(await ask("the of")).toMatchObject({
        papers: null,
        ignored: ["the", "of"],
        marks: false,
      });
      expect(await ask("")).toMatchObject({ papers: null, ignored: [] });
      const some = await ask('the planner "to be" or PDDL');
      expect(some.ignored).toEqual(["the", '"to be"', "or"]);
      expect(some.papers).toHaveLength(1);
      expect(some.papers[0]).toMatchObject({ text: "pdf", pages: 2, inRecord: false });
      expect(await ask("-hybrid")).toMatchObject({ marks: false });
      expect((await ask("x".repeat(600))).status).toBe(400);
      expect((await ask("planner", "no-such-study")).status).toBe(404);

      const other = await prisma.study.create({ data: { title: "Another", description: "" } });
      await add("Elsewhere", { studyId: other.id, abstract: "A hybrid planner." });
      expect(await found("hybrid planner", other.id)).toEqual(["Elsewhere"]);
      expect(await found("hybrid")).not.toContain("Elsewhere");

      // In which papers, on how many pages, and whether in the record
      const { papers } = await ask("hierarchical OR survey");
      const byTitle = new Map(
        (await prisma.source.findMany({ where: { studyId } })).map((s) => [s.id, s.title]),
      );
      expect(
        (papers as import("./found").FoundPaper[])
          .map((p) => [byTitle.get(p.id), p.text, p.pages, p.inRecord])
          .sort(),
      ).toEqual([
        ["A survey post", "page", 1, true],
        ["Hybrid planning", "pdf", 1, false],
        ["Only a record", null, 0, true],
      ]);
    });

    it("shows where the words stand", async () => {
      const papers = await prisma.source.findMany({ where: { studyId } });
      const id = (title: string) => papers.find((paper) => paper.title === title)!.id;
      const request = new NextRequest("http://x/passages", {
        method: "POST",
        body: JSON.stringify({
          q: 'planner "language model" survey',
          ids: papers.map((p) => p.id),
        }),
      });
      const reply = await passagesRoute(request, { params: Promise.resolve({ id: studyId }) });
      const { passages } = await reply.json();
      const { MARK_START: a, MARK_END: z } = await import("./found");

      // A piece is cut out of its page: it may begin after the first word
      expect(passages[id("Hybrid planning")]).toEqual([
        {
          from: "pdf",
          page: 1,
          text: `combine a symbolic ${a}planner${z} with a ${a}language${z} ${a}model${z} for long-horizon tasks`,
        },
        expect.objectContaining({ from: "pdf", page: 3 }),
      ]);
      expect(passages[id("Reinforcement learning")]).toEqual([
        { from: "pdf", page: 2, text: `hybrid approach needs no ${a}planner${z}` },
      ]);
      expect(passages[id("A survey post")]).toEqual([
        expect.objectContaining({ from: "page", page: 1 }),
      ]);
      // A paper without a text shows its abstract
      expect(passages[id("Only a record")]).toEqual([
        {
          from: "abstract",
          page: null,
          text: `${a}survey${z} hierarchical reinforcement learning for robots`,
        },
      ]);

      // A query that only excludes marks nothing
      const none = new NextRequest("http://x/passages", {
        method: "POST",
        body: JSON.stringify({ q: "-planner", ids: papers.map((p) => p.id) }),
      });
      const empty = await passagesRoute(none, { params: Promise.resolve({ id: studyId }) });
      expect(await empty.json()).toEqual({ passages: {} });
    });

    it("hands out what it found as a table, one line for each place", async () => {
      const ask = async (q: string) => {
        const request = new NextRequest(`http://x/search?download=1&q=${encodeURIComponent(q)}`);
        return searchRoute(request, { params: Promise.resolve({ id: studyId }) });
      };
      const reply = await ask('planner OR "language model" OR survey');
      expect(reply.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
      expect(reply.headers.get("Content-Disposition")).toMatch(
        /filename="text-search-\d{4}-\d\d-\d\d\.csv"/,
      );
      // The file begins with the mark that tells Excel its letters; reading it as text drops it
      const bytes = new Uint8Array(await reply.clone().arrayBuffer());
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const lines = (await reply.text()).trim().split("\r\n");
      expect(lines[0]).toBe(
        '"search","title","authors","year","doi","status","stored_text","pages_with_the_words","in_the_record","where","passage"',
      );
      const cells = lines.slice(1).map((row) => row.slice(1, -1).split('","'));
      // The paper with the words on most pages first, each of its places on a line of its own
      expect(cells.map((row) => [row[1], row[6], row[7], row[8], row[9]])).toEqual([
        ["Hybrid planning", "PDF", "2", "", "p. 1"],
        ["Hybrid planning", "PDF", "2", "", "p. 3"],
        ["A survey post", "web page", "1", "yes", "part 1"],
        ["Reinforcement learning", "PDF", "1", "", "p. 2"],
        ["Only a record", "none", "0", "yes", "abstract"],
      ]);
      expect(cells[0][0]).toBe('planner OR ""language model"" OR survey');
      expect(cells[0][10]).toBe(
        "combine a symbolic planner with a language model for long-horizon tasks",
      );
      expect(cells[4].slice(2, 6)).toEqual(["Hopper, Grace", "", "", "Pending"]);

      // A paper without a stored text has the line of its abstract
      const record = (await (await ask("reinforcement -agent")).text()).trim().split("\r\n");
      expect(record).toHaveLength(2);
      expect(record[1]).toContain('"Only a record"');
      expect(record[1]).toMatch(
        /"abstract","survey hierarchical reinforcement learning for robots"$/,
      );
      // ... and one that is found by its author alone has a line too, without a passage
      const author = (await (await ask("hopper")).text()).trim().split("\r\n");
      expect(author).toHaveLength(2);
      expect(author[1]).toMatch(/"Only a record".*"none","0","yes","record",""$/);
      const excluding = (await (await ask("-hybrid -survey")).text()).trim().split("\r\n");
      expect(excluding).toHaveLength(1);
      expect((await ask("the of")).status).toBe(400);
    });

    it("shows the pages with the most of the words, at most three of a paper", async () => {
      const pages = Array.from({ length: 12 }, (_, n) =>
        n === 7 ? "Quokka quokka quokka and quokka." : `Page ${n + 1} names the quokka once.`,
      );
      const paper = await withPdf("An animal", ["Nothing here.", ...pages]);
      await read();
      const query = await search.askQuery(parseQuery("quokka"));
      const [hit] = await search.searchStudy(studyId, query);
      expect(hit).toEqual({ id: paper.id, text: "pdf", pages: 12, inRecord: false });
      const passages = (await search.passagesOf(studyId, [paper.id], query.any!))[paper.id];
      // The page that says it most, and the first ones; in the order of the paper
      expect(passages.map((passage) => passage.page)).toEqual([2, 3, 9]);
    });

    it("goes with the study when it is exported and imported", async () => {
      const exported = (await transfer.exportStudy(studyId, { includeFiles: false }))!;
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        exported.stream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        exported.stream.on("end", () => resolve());
        exported.stream.on("error", reject);
      });
      const copy = await transfer.importStudy(Buffer.concat(chunks), { asCopy: true });
      expect(copy.tables).toMatchObject({ SourceText: 3, SourceTextPage: 6 });
      // The copy is searched at once: the database works out the words of what comes in
      expect(await found('"hybrid planner"', copy.studyId)).toEqual(["Hybrid planning"]);
      expect(await found("hopper", copy.studyId)).toEqual(["Only a record"]);
      // ... and its texts count as read, of the files that the copy names
      expect(await textsOverview(copy.studyId)).toMatchObject({ withFile: 3, read: 3, toRead: 0 });
    });
  });

  it("answers the routes of the page", async () => {
    await withPdf("A paper", ["Some text."]);
    const context = { params: Promise.resolve({ id: studyId }) };
    const before = await (await overviewRoute(new NextRequest("http://x/texts"), context)).json();
    expect(before).toMatchObject({ withFile: 1, toRead: 1, read: 0 });
    const start = new NextRequest("http://x/read", { method: "POST", body: "{}" });
    const started = await readRoute(start, context);
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ papers: 1 });
    await vi.waitFor(async () =>
      expect(await textsOverview(studyId)).toMatchObject({ read: 1, running: false }),
    );
    const missing = { params: Promise.resolve({ id: "no-such-study" }) };
    expect((await overviewRoute(new NextRequest("http://x/texts"), missing)).status).toBe(404);
    expect(
      (await readRoute(new NextRequest("http://x/read", { method: "POST" }), missing)).status,
    ).toBe(404);
  });
});
