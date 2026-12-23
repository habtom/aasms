// @vitest-environment node
/**
 * The full-text screening and the PDF upload, through their routes, on a real database
 * and with a python service that answers from a script. Only when TEST_DATABASE_URL is
 * set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { NextRequest } from "next/server";

const url = process.env.TEST_DATABASE_URL;
const PDF = "%PDF-1.4 the text of the paper";

describe.skipIf(!url)("full-text screening", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let folder: string;
  let studyId: string;
  let count = 0;
  let reply: (title: string) => Record<string, unknown> | Response;
  const calls: { endpoint: string; title: string; body: Record<string, any> }[] = [];

  const include = {
    recommendation: "include",
    needsReview: false,
    confidence: 0.9,
    inclusionReasoning: "It plans.",
    exclusionReasoning: "",
    inclusionCriteria: [
      {
        criterion: "IC1",
        decision: true,
        votingDetails: {
          votes: [
            { provider: "claude", model: "m1", decision: true, confidence: 0.9, quote: "plans" },
            { provider: "openai", model: "m2", decision: true, confidence: 0.9 },
          ],
          agreementRatio: 1,
          voteCount: 2,
          totalVoters: 2,
        },
      },
    ],
    exclusionCriteria: [],
    votingEnabled: true,
    votingSummary: { splitDecisions: 0 },
    usage: [{ provider: "claude", model: "m1", calls: 1, input_tokens: 100, output_tokens: 10 }],
  };
  const exclude = {
    ...include,
    recommendation: "exclude",
    exclusionReasoning: "Not about planning.",
    inclusionCriteria: [{ criterion: "IC1", decision: false }],
  };
  const review = {
    ...include,
    recommendation: "exclude",
    needsReview: true,
    inclusionCriteria: [{ criterion: "IC1", decision: false, undecided: true }],
  };

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "full-text-"));
    process.env.FILE_STORE_DIR = folder;
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const endpoint = input.replace(/^.*\/api\//, "");
        if (endpoint === "screening-config") {
          return Response.json({
            version: { commit: "abc1234", local_changes: false },
            mode: "per_criterion",
            voting: true,
            models: [],
            prompt_fingerprint: "f",
            test_mode: true,
            full_text_concurrency: 2,
          });
        }
        if (endpoint === "screening-estimate") return Response.json({ papers: 1 });
        const given =
          init?.body instanceof FormData
            ? JSON.parse(String(init.body.get("payload")))
            : JSON.parse(String(init?.body));
        const title = (given.source_content ?? given.source).title as string;
        calls.push({ endpoint, title, body: given });
        const answer = reply(title);
        return answer instanceof Response ? answer : Response.json(answer);
      }),
    );
    const study = await prisma.study.create({
      data: {
        title: "Full text",
        researchQuestions: { create: [{ question: "RQ1", order: 0 }] },
        parameters: {
          create: { inclusionCriteria: { create: [{ criterion: "IC1", order: 0 }] } },
        },
      },
    });
    studyId = study.id;
  });

  beforeEach(async () => {
    calls.length = 0;
    reply = () => include;
    await prisma.source.deleteMany({ where: { studyId } });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (prisma) {
      await prisma.study.deleteMany({ where: { id: studyId } });
      await prisma.$disconnect();
    }
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  const add = (title: string, data: Record<string, unknown> = {}) =>
    prisma.source.create({
      data: {
        studyId,
        title,
        abstract: "An abstract.",
        type: "PDF",
        sourceCategory: "FORMAL",
        status: "PENDING",
        screeningVerdict: "INCLUDE",
        needsPdf: true,
        ...data,
      },
    });
  const read = (id: string) =>
    prisma.source.findUniqueOrThrow({
      where: { id },
      include: { analysis: { include: { votes: true } } },
    });
  const upload = async (id: string, content = PDF) => {
    const { POST } = await import("@/app/api/studies/[id]/sources/[sourceId]/upload-pdf/route");
    const form = new FormData();
    form.append("file", new Blob([content]), "paper.pdf");
    const response = await POST(
      new NextRequest("http://localhost/upload", { method: "POST", body: form }),
      { params: Promise.resolve({ id: studyId, sourceId: id }) },
    );
    return { status: response.status, body: await response.json() };
  };
  const withPdf = async (title: string) => {
    const paper = await add(title);
    const { uploadFile } = await import("@/lib/file-store");
    const storagePath = `studies/${studyId}/${++count}.pdf`;
    await uploadFile(storagePath, Buffer.from(PDF), { "Content-Type": "application/pdf" });
    return prisma.source.update({
      where: { id: paper.id },
      data: { storagePath, hasPdf: true, needsPdf: false },
    });
  };

  it("screens a kept paper on the PDF that is uploaded, and records votes and run", async () => {
    const paper = await add("Fits");
    expect(await upload(paper.id)).toEqual({
      status: 200,
      body: { stored: true, outcome: "include" },
    });
    expect(calls).toMatchObject([
      {
        endpoint: "analyze-inclusion/file",
        body: {
          study_parameters: { inclusion_criteria: ["IC1"], research_questions: ["RQ1"] },
        },
      },
    ]);
    const after = await read(paper.id);
    // Included by the tool; the title and abstract verdict stays as it was
    expect(after).toMatchObject({
      status: "INCLUDED",
      finalDecision: null,
      screeningVerdict: "INCLUDE",
      fullTextVerdict: "INCLUDE",
      hasPdf: true,
      needsPdf: false,
    });
    expect(after.analysis!.votes).toHaveLength(2);
    expect(after.analysis!.votes[0]).toMatchObject({ stage: "FULL_TEXT" });
    const run = await prisma.screeningRun.findUniqueOrThrow({
      where: { id: after.analysis!.votes[0].runId! },
    });
    expect(run).toMatchObject({ stage: "FULL_TEXT", status: "FINISHED", included: 1 });
  });

  it("excludes on a decided criterion and leaves an open one to a person", async () => {
    const [out, open] = [await add("Out"), await add("Open")];
    reply = (title) => (title === "Out" ? exclude : review);
    expect((await upload(out.id)).body.outcome).toBe("exclude");
    expect((await upload(open.id)).body.outcome).toBe("review");
    expect(await read(out.id)).toMatchObject({
      status: "EXCLUDED",
      fullTextVerdict: "EXCLUDE",
      decisionRationale: "Not about planning.",
    });
    expect(await read(open.id)).toMatchObject({
      status: "NEEDS_REVIEW",
      fullTextVerdict: "REVIEW",
      finalDecision: null,
    });
  });

  it("keeps the PDF and the paper's place when the models cannot be reached", async () => {
    const paper = await add("Unlucky");
    reply = () => Response.json({ error: "All providers failed" });
    const { status, body } = await upload(paper.id);
    expect(status).toBe(200);
    expect(body).toMatchObject({ stored: true, outcome: null });
    expect(body.error).toMatch(/PDF is stored.*All providers failed/);
    expect(await read(paper.id)).toMatchObject({
      status: "PENDING",
      hasPdf: true,
      fullTextVerdict: null,
    });
  });

  it("only stores the PDF of a paper that is decided, and refuses other files", async () => {
    const byPerson = await add("Included by a person", { status: "INCLUDED", needsPdf: false });
    const out = await add("Excluded", { status: "EXCLUDED", finalDecision: "EXCLUDE" });
    expect((await upload(byPerson.id)).body).toEqual({ stored: true, outcome: null });
    expect((await upload(out.id)).body).toEqual({ stored: true, outcome: null });
    expect(calls).toEqual([]);
    expect(await read(byPerson.id)).toMatchObject({ status: "INCLUDED", hasPdf: true });
    expect(await read(out.id)).toMatchObject({ status: "EXCLUDED", hasPdf: true });
    expect(await upload(byPerson.id, "<html>Sign in to read</html>")).toMatchObject({
      status: 400,
      body: { error: "This file is not a PDF." },
    });
  });

  it("screens every paper whose text is there, and only those", async () => {
    const { startFullTextScreening } = await import("./full-text");
    const ready = [await withPdf("One"), await withPdf("Two"), await withPdf("Three")];
    const waiting = await add("No PDF yet");
    const decided = await withPdf("Decided");
    await prisma.source.update({ where: { id: decided.id }, data: { status: "INCLUDED" } });
    reply = (title) => {
      if (title === "Two") return exclude;
      return title === "Three" ? new Response("busy", { status: 503 }) : include;
    };
    const run = await startFullTextScreening(studyId, { startedBy: "0000-0001" });
    expect(run.papers).toBe(3);
    await expect(startFullTextScreening(studyId)).rejects.toMatchObject({ status: 409 });
    await run.done;

    expect(calls.map((c) => c.title).sort()).toEqual(["One", "Three", "Two"]);
    const statuses = await Promise.all(ready.map(async (p) => (await read(p.id)).status));
    // A failure decides nothing: the paper waits to be screened again
    expect(statuses).toEqual(["INCLUDED", "EXCLUDED", "PENDING"]);
    expect((await read(waiting.id)).status).toBe("PENDING");
    expect(await prisma.screeningRun.findUnique({ where: { id: run.runId } })).toMatchObject({
      status: "FINISHED",
      included: 1,
      excluded: 1,
      failed: 1,
      startedBy: "0000-0001",
      paperCount: 3,
    });
    // Only what failed is taken the next time
    reply = () => include;
    const again = await startFullTextScreening(studyId);
    expect(again.papers).toBe(1);
    await again.done;
    await expect(startFullTextScreening(studyId)).rejects.toThrow(/No paper waits/);
  });

  it("stops after the papers in hand when asked to", async () => {
    const { startFullTextScreening } = await import("./full-text");
    const { requestStop } = await import("@/lib/screening-runs");
    for (let i = 0; i < 6; i++) await withPdf(`Paper ${i}`);
    let stop = () => {};
    reply = () => {
      stop();
      return include;
    };
    const run = await startFullTextScreening(studyId);
    stop = () => void requestStop(studyId, run.runId);
    await run.done;
    const record = await prisma.screeningRun.findUniqueOrThrow({ where: { id: run.runId } });
    expect(record.status).toBe("STOPPED");
    expect(record.included).toBeLessThan(6);
    const left = await prisma.source.count({ where: { studyId, status: "PENDING" } });
    expect(left).toBe(6 - record.included);
  });

  it("stops when a provider answers no more, says so until the next run, and goes on", async () => {
    const { startFullTextScreening } = await import("./full-text");
    const { GET } = await import("@/app/api/studies/[id]/runs/live/route");
    const live = async () => {
      const params = { params: Promise.resolve({ id: studyId }) };
      return (await GET(new NextRequest("http://localhost/live"), params)).json();
    };
    for (let i = 0; i < 8; i++) await withPdf(`Paper ${i}`);
    const error = "OpenAI answers no more: the account has no credit left.";
    reply = () =>
      calls.length > 3 ? { error, trouble: "lasting", usage: include.usage } : include;
    const run = await startFullTextScreening(studyId);
    await run.done;

    const record = await prisma.screeningRun.findUniqueOrThrow({ where: { id: run.runId } });
    expect(record).toMatchObject({ status: "STOPPED", included: 3, problem: error });
    // No more than the papers in hand were asked about, and what they used is counted
    expect(calls.length).toBe(3 + record.failed);
    expect(record.failed).toBeLessThanOrEqual(2);
    expect(record.usage).toMatchObject([{ model: "m1", calls: calls.length }]);
    expect(await live()).toEqual({
      runs: [],
      stopped: [{ id: run.runId, kind: "full_text", problem: error, judged: 3, total: 8 }],
    });

    reply = () => include;
    const rest = await startFullTextScreening(studyId);
    expect(rest.papers).toBe(5);
    await rest.done;
    expect((await live()).stopped).toEqual([]);
    expect(await prisma.source.count({ where: { studyId, status: "INCLUDED" } })).toBe(8);
  });

  it("screens a paper added by hand on title and abstract when it has no text", async () => {
    const paper = await add("By hand", { status: "READY_FOR_ANALYSIS", needsPdf: false });
    reply = () => ({
      is_relevant: true,
      needs_review: false,
      confidence: 0.9,
      reasoning: "Fits",
      inclusion_criteria: [],
      exclusion_criteria: [],
    });
    const { POST } = await import("@/app/api/studies/[id]/sources/[sourceId]/analyze/route");
    const params = { params: Promise.resolve({ id: studyId, sourceId: paper.id }) };
    const response = await POST(new NextRequest("http://localhost/a", { method: "POST" }), params);
    expect(await response.json()).toMatchObject({ outcome: "include" });
    expect(calls).toMatchObject([
      {
        endpoint: "import/check-relevance",
        body: { inclusion_criteria: ["IC1"], source: { title: "By hand" } },
      },
    ]);
    // Kept, and waiting for its PDF, like an imported paper
    expect(await read(paper.id)).toMatchObject({
      status: "PENDING",
      needsPdf: true,
      screeningVerdict: "INCLUDE",
      fullTextVerdict: null,
    });
    const again = await POST(new NextRequest("http://localhost/a", { method: "POST" }), params);
    expect(again.status).toBe(409);
  });

  describe("a stored file without text", () => {
    /** What the python service says of a file in which it finds no text */
    const noText = (reason = "scan") =>
      Response.json({ detail: { code: "no_text", reason } }, { status: 422 });
    const noted = (sourceId: string) => prisma.sourceText.findUnique({ where: { sourceId } });
    /** The papers as the Sources page lists them */
    const listed = async () => {
      const { GET } = await import("@/app/api/studies/[id]/route");
      const params = { params: Promise.resolve({ id: studyId }) };
      const body = await (await GET(new NextRequest("http://localhost/s"), params)).json();
      const sources = body.data.sources as { title: string; withoutText: boolean }[];
      return Object.fromEntries(sources.map((s) => [s.title, s.withoutText]));
    };

    it("gets no verdict: the paper waits, and a copy with text is screened", async () => {
      const { startFullTextScreening } = await import("./full-text");
      const { pdfOverview } = await import("@/lib/services/pdfs/overview");
      const { studyProgress } = await import("@/lib/services/study/progress-service");
      const fullText = async () =>
        (await studyProgress(studyId))!.find((step) => step.key === "fullText")!;
      const paper = await add("Scanned");
      reply = () => noText();
      const { status, body } = await upload(paper.id);
      expect(status).toBe(200);
      expect(body).toEqual({
        stored: true,
        outcome: null,
        withoutText: true,
        error:
          "The PDF is stored, but the paper was not screened on it. The PDF is a scan: its pages are pictures, and the tool reads only text. " +
          "No model is asked about a file without text: the paper waits for a copy with text, or for your decision.",
      });
      // Nothing that could pass for a verdict on the full text
      const waiting = await read(paper.id);
      expect(waiting).toMatchObject({ status: "PENDING", hasPdf: true, fullTextVerdict: null });
      expect(waiting.analysis).toBeNull();
      expect(await noted(paper.id)).toMatchObject({ kind: "PDF", problem: "scan", characters: 0 });
      const run = await prisma.screeningRun.findFirstOrThrow({
        where: { studyId },
        orderBy: { startedAt: "desc" },
      });
      expect(run).toMatchObject({ status: "FINISHED", failed: 1, included: 0 });
      expect(run.problem).toMatch(/^"Scanned": The PDF is a scan/);

      // It is marked, not counted as ready, and not taken again
      expect(await listed()).toEqual({ Scanned: true });
      expect(await pdfOverview(studyId)).toMatchObject({
        ready: 0,
        missing: [],
        withoutText: [{ id: paper.id, title: "Scanned", why: expect.stringMatching(/is a scan/) }],
      });
      expect((await fullText()).next?.text).toBe("See 1 paper without text");
      calls.length = 0;
      await expect(startFullTextScreening(studyId)).rejects.toThrow(/No paper waits/);
      expect(calls).toEqual([]);

      // A copy with text takes its place, under the same path
      reply = () => include;
      expect((await upload(paper.id)).body).toEqual({ stored: true, outcome: "include" });
      expect(await read(paper.id)).toMatchObject({
        status: "INCLUDED",
        fullTextVerdict: "INCLUDE",
      });
      expect(await listed()).toEqual({ Scanned: false });
      expect((await pdfOverview(studyId))!.withoutText).toEqual([]);
    });

    it("is passed over by a run, which says how many there were", async () => {
      const { startFullTextScreening } = await import("./full-text");
      const paper = await withPdf("With text");
      const scans = [await withPdf("A scan"), await withPdf("Locked")];
      reply = (title) =>
        title === "With text"
          ? include
          : noText(title === "Locked" ? "The PDF is locked with a password." : "scan");
      const run = await startFullTextScreening(studyId);
      expect(run.papers).toBe(3);
      await run.done;
      expect(await prisma.screeningRun.findUnique({ where: { id: run.runId } })).toMatchObject({
        status: "FINISHED",
        included: 1,
        failed: 2,
        problem:
          "2 papers were not screened: their stored files hold no text. They wait for copies with text, or for a person.",
      });
      expect((await read(paper.id)).status).toBe("INCLUDED");
      for (const scan of scans) {
        expect(await read(scan.id)).toMatchObject({
          status: "PENDING",
          fullTextVerdict: null,
          analysis: null,
        });
      }
      expect(await noted(scans[1].id)).toMatchObject({
        problem: "The PDF is locked with a password.",
      });
      expect(await listed()).toEqual({ "With text": false, "A scan": true, Locked: true });
      await expect(startFullTextScreening(studyId)).rejects.toThrow(/No paper waits/);
    });

    it("keeps the words that the search has read further on in the file", async () => {
      const { startFullTextScreening } = await import("./full-text");
      const paper = await withPdf("A thesis");
      const readAt = new Date();
      await prisma.sourceText.create({
        data: {
          sourceId: paper.id,
          kind: "PDF",
          path: paper.storagePath!,
          pages: 80,
          characters: 27,
          readAt,
          parts: { create: [{ page: 61, text: "The planner repairs a plan." }] },
        },
      });
      const why = "The first 50 of its 80 pages are pictures, and the screening reads no further.";
      reply = () => noText(why);
      const run = await startFullTextScreening(studyId);
      await run.done;
      expect(
        await prisma.sourceText.findUnique({
          where: { sourceId: paper.id },
          include: { parts: { select: { page: true } } },
        }),
      ).toMatchObject({ pages: 80, problem: why, readAt, parts: [{ page: 61 }] });
      await expect(startFullTextScreening(studyId)).rejects.toThrow(/No paper waits/);
    });

    it("is noted of the file that was opened, not of one that came meanwhile", async () => {
      const { noteNoText } = await import("@/lib/services/texts/read");
      const { storePdf } = await import("@/lib/services/pdfs/store");
      const paper = await withPdf("Replaced");
      const began = new Date(Date.now() - 1000);
      await storePdf(paper, Buffer.from(PDF), { status: "uploaded" });
      await noteNoText(paper.id, "scan", began);
      expect(await noted(paper.id)).toBeNull();
      await noteNoText(paper.id, "scan", new Date());
      expect(await noted(paper.id)).toMatchObject({ problem: "scan" });
    });

    it("may be a web page, whose text is beside it", async () => {
      const { startFullTextScreening } = await import("./full-text");
      const { uploadFile } = await import("@/lib/file-store");
      const page = async (title: string, text: string | null) => {
        const storagePath = `studies/${studyId}/${++count}.html`;
        await uploadFile(storagePath, Buffer.from("<p>A page</p>"));
        if (text !== null) {
          await uploadFile(storagePath.replace(".html", ".txt"), Buffer.from(text));
        }
        return add(title, { type: "WEBPAGE", needsPdf: false, storagePath });
      };
      const post = await page("A post", "Agents that plan.");
      const empty = [await page("Empty", " \n"), await page("Lost", null)];
      const run = await startFullTextScreening(studyId);
      expect(run.papers).toBe(3);
      await run.done;
      expect(calls).toMatchObject([
        {
          endpoint: "analyze-inclusion/text",
          body: { source_content: { title: "A post", content_excerpt: "Agents that plan." } },
        },
      ]);
      expect((await read(post.id)).status).toBe("INCLUDED");
      for (const { id } of empty) {
        expect(await read(id)).toMatchObject({ status: "PENDING", fullTextVerdict: null });
        expect(await noted(id)).toMatchObject({
          kind: "PAGE",
          problem: "The stored page holds no text.",
        });
      }
    });

    it("leaves a paper added by hand to its title and abstract", async () => {
      const { POST } = await import("@/app/api/studies/[id]/sources/[sourceId]/analyze/route");
      const analyze = async (sourceId: string) => {
        const params = { params: Promise.resolve({ id: studyId, sourceId }) };
        const request = new NextRequest("http://localhost/a", { method: "POST" });
        const response = await POST(request, params);
        return { status: response.status, body: await response.json() };
      };
      const byHand = async (title: string, abstract: string | null) => {
        const { id } = await withPdf(title);
        return prisma.source.update({
          where: { id },
          data: { status: "READY_FOR_ANALYSIS", screeningVerdict: null, abstract },
        });
      };
      const paper = await byHand("By hand", "An abstract.");
      reply = () =>
        calls.at(-1)!.endpoint === "analyze-inclusion/file"
          ? noText()
          : {
              is_relevant: true,
              needs_review: false,
              confidence: 0.9,
              reasoning: "Fits",
              inclusion_criteria: [],
              exclusion_criteria: [],
            };
      expect((await analyze(paper.id)).body).toMatchObject({ outcome: "include" });
      expect(calls.map((c) => c.endpoint)).toEqual([
        "analyze-inclusion/file",
        "import/check-relevance",
      ]);
      // Its verdict is one on title and abstract; for the full text it waits
      expect(await read(paper.id)).toMatchObject({
        status: "PENDING",
        screeningVerdict: "INCLUDE",
        fullTextVerdict: null,
      });
      expect(await listed()).toEqual({ "By hand": true });

      const bare = await byHand("No abstract", null);
      expect(await analyze(bare.id)).toEqual({
        status: 400,
        body: {
          error:
            "The paper has no abstract, and its stored file holds no text to screen. The PDF is a scan: its pages are pictures, and the tool reads only text.",
        },
      });
      expect((await read(bare.id)).status).toBe("READY_FOR_ANALYSIS");
    });
  });
});
