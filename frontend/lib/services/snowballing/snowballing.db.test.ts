// @vitest-environment node
/**
 * Rounds of snowballing on a real database: what is found, left out and taken into the
 * screening, and when it ends. Only when TEST_DATABASE_URL is set (the CI's database job).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundRecord, LookUpReply } from "./types";

const url = process.env.TEST_DATABASE_URL;

const record = (title: string, more: Partial<FoundRecord> = {}): FoundRecord => ({
  title,
  authors: ["Ada Lovelace"],
  year: 2023,
  publication_date: "2023-05-01",
  venue: "Journal of Plans",
  doi: null,
  abstract: "We plan.",
  url: null,
  type: "article",
  language: "en",
  retracted: false,
  cited_by: 1,
  openalex_id: null,
  semantic_scholar_id: null,
  contexts: [],
  ...more,
});

describe.skipIf(!url)("snowballing", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let rounds: typeof import("./rounds");
  let candidates: typeof import("./candidates");
  let overview: typeof import("./overview");
  let matrix: typeof import("./matrix");
  let studyId: string;
  let start: string[] = [];
  /** What the python service answers, by the title that is looked up */
  let web: Record<string, Partial<LookUpReply> | "down"> = {};
  const asked: Record<string, unknown>[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    [rounds, candidates, overview, matrix] = await Promise.all([
      import("./rounds"),
      import("./candidates"),
      import("./overview"),
      import("./matrix"),
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        asked.push(body);
        const reply = web[body.title] ?? {};
        if (reply === "down") return Response.json({ error: "No index answered." });
        return Response.json({
          references: [],
          citations: [],
          services: {},
          problems: [],
          ...reply,
        });
      }),
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!prisma) return;
    if (studyId) await prisma.study.deleteMany({ where: { id: studyId } });
    await prisma.$disconnect();
  });

  // Two included papers, one kept, and one excluded
  beforeEach(async () => {
    asked.length = 0;
    web = {};
    if (studyId) await prisma.study.deleteMany({ where: { id: studyId } });
    const paper = (title: string, status: "INCLUDED" | "PENDING" | "EXCLUDED", year: number) => ({
      title,
      status,
      type: "PDF" as const,
      sourceCategory: "FORMAL" as const,
      authors: ["Ada Lovelace", "Ben Sample"],
      publicationDate: new Date(Date.UTC(year, 0, 1)),
    });
    const study = await prisma.study.create({
      data: {
        title: "Snowballing",
        sources: {
          create: [
            paper("Planning Agents Combined in the First Way", "INCLUDED", 2024),
            paper("Planning Agents Combined in the Second Way", "INCLUDED", 2025),
            paper("A Kept Paper About Planning Agents", "PENDING", 2022),
            paper("An Excluded Paper About Something Else", "EXCLUDED", 2021),
          ],
        },
      },
      include: { sources: { orderBy: { title: "asc" } } },
    });
    studyId = study.id;
    start = study.sources.filter((s) => s.status === "INCLUDED").map((s) => s.id);
  });

  const round = async (input: object = {}) => {
    const started = await rounds.startRound(
      studyId,
      rounds.roundSchema.parse({ sourceIds: start, ...input }),
    );
    await started.done;
    return started.roundId;
  };
  const page = (roundId: string, state: "OPEN" | "LEFT_OUT" | "KNOWN" | "TAKEN" = "OPEN") =>
    candidates.listCandidates(studyId, roundId, candidates.listSchema.parse({ state }));

  it("keeps every paper once, with all the papers it was found through", async () => {
    web = {
      "Planning Agents Combined in the First Way": {
        references: [
          record("A Shared Foundation of Planning Agents", { contexts: ["We build on [1]."] }),
          record("An excluded paper about something else.", { year: 2021 }),
          // Its own preprint is not a paper it cites
          record("Planning Agents Combined in the First Way", { year: 2024 }),
        ],
      },
      "Planning Agents Combined in the Second Way": {
        references: [
          record("A Shared Foundation of Planning Agents"),
          record("Planning Agents Combined in the First Way", { year: 2024 }),
        ],
        citations: [record("A Later Paper That Builds on It", { year: 2026 })],
      },
    };
    const roundId = await round();

    const open = await page(roundId);
    // Found through both papers: it comes first
    expect(open.papers.map((p) => [p.title, p.through.length])).toEqual([
      ["A Shared Foundation of Planning Agents", 2],
      ["A Later Paper That Builds on It", 1],
    ]);
    expect(open.papers[0].through.flatMap((t) => t.contexts)).toEqual(["We build on [1]."]);
    const known = await page(roundId, "KNOWN");
    expect(known.papers.map((p) => p.source?.status).sort()).toEqual(["EXCLUDED", "INCLUDED"]);

    const {
      rounds: [first],
      citations,
      groups,
      starts,
    } = (await overview.snowballingOverview(studyId))!;
    expect(first).toMatchObject({
      number: 1,
      found: 4,
      known: 2,
      examined: 2,
      open: 2,
      seeds: { total: 2, done: 2, failed: 0 },
      backwardFound: { examined: 1 },
      forwardFound: { examined: 1 },
    });
    // The one start paper cites the other
    expect([citations.present, groups]).toEqual([1, 1]);
    expect(starts).toEqual([]);
  });

  it("leaves out by the basic criteria, by title, and what an earlier round left out", async () => {
    web = {
      "Planning Agents Combined in the First Way": {
        references: [
          record("A Foundation From Long Ago, Too Old", { year: 1999 }),
          record("Grundlagen des Planens mit Agenten", { language: "de" }),
          record("A Withdrawn Paper About Planning", { retracted: true }),
          record("Something About Cooking With Fire"),
          record("A Relevant Paper About Hybrid Agents"),
        ],
      },
    };
    const roundId = await round({ yearFrom: 2015 });
    expect(asked[0]).toMatchObject({ backward: true, forward: true, year_from: 2015 });
    expect((await page(roundId, "LEFT_OUT")).papers.map((p) => p.reason).sort()).toEqual([
      "retracted",
      "year",
    ]);
    const { kinds } = (await overview.snowballingOverview(studyId))!;
    expect(kinds?.languages).toEqual([
      { value: "en", papers: 2 },
      { value: "de", papers: 1 },
    ]);
    await candidates.changeCandidates(studyId, roundId, {
      action: "leave_out",
      by: "language",
      values: ["de"],
    });
    const cooking = (await page(roundId)).papers.find((p) => p.title.includes("Cooking"))!;
    const changed = await candidates.changeCandidates(studyId, roundId, {
      action: "leave_out",
      ids: [cooking.id],
      reason: "title",
    });
    expect(changed).toBe(1);

    // Nothing starts while papers wait
    await expect(round()).rejects.toThrow("Round 1 still has 1 paper to look at");
    const taken = await candidates.takeCandidates(studyId, roundId);
    expect(taken.sourceIds).toHaveLength(1);
    await prisma.source.update({ where: { id: taken.sourceIds[0] }, data: { status: "INCLUDED" } });

    web["A Relevant Paper About Hybrid Agents"] = {
      references: [record("Something About Cooking With Fire")],
    };
    const second = await round({ sourceIds: taken.sourceIds });
    expect((await page(second, "LEFT_OUT")).papers.map((p) => p.reason)).toEqual(["seen"]);
  });

  it("takes papers into the screening, counts what came of them, and ends without new ones", async () => {
    web = {
      "Planning Agents Combined in the First Way": {
        references: [
          record("A Paper That Will Be Included Later", {
            doi: "10.1000/in",
            type: "conference paper",
          }),
          record("A Paper That Will Be Excluded Later"),
        ],
        citations: [record("Another One That Will Be Excluded")],
      },
    };
    const roundId = await round();
    const { batchId } = await candidates.takeCandidates(studyId, roundId);
    const papers = await prisma.source.findMany({ where: { importBatchId: batchId } });
    expect(papers).toHaveLength(3);
    const included = papers.find((p) => p.doi === "10.1000/in")!;
    expect(included).toMatchObject({
      status: "ANALYZING_INCLUSION",
      venueType: "CONFERENCE",
      sourceOrigins: ["SNOWBALLING"],
      needsPdf: true,
    });

    let state = (await overview.snowballingOverview(studyId))!;
    expect(state.rounds[0]).toMatchObject({ taken: 3, undecided: 3, included: 0 });
    expect(state.complete).toBe(false);

    await prisma.source.updateMany({
      where: { importBatchId: batchId },
      data: { status: "EXCLUDED" },
    });
    await prisma.source.update({ where: { id: included.id }, data: { status: "INCLUDED" } });
    state = (await overview.snowballingOverview(studyId))!;
    expect(state.rounds[0]).toMatchObject({
      undecided: 0,
      included: 1,
      efficiency: 1 / 3,
      backwardFound: { examined: 2, included: 1, efficiency: 1 / 2 },
      forwardFound: { examined: 1, included: 0, efficiency: 0 },
    });
    // The next round goes out from the new paper, and finds nothing
    expect(state.starts.map((s) => s.id)).toEqual([included.id]);
    await round({ sourceIds: [included.id] });
    state = (await overview.snowballingOverview(studyId))!;
    expect(state.rounds).toHaveLength(2);
    expect(state.complete).toBe(true);
    expect(state.activeAuthors[0].papers).toBe(3);

    // A paper that goes out later takes with it what was found only through it
    await prisma.source.update({ where: { id: start[0] }, data: { status: "EXCLUDED" } });
    const { unfounded } = (await overview.snowballingOverview(studyId))!;
    expect(unfounded.map((p) => p.id)).toEqual(
      (await page(roundId, "TAKEN")).papers
        .filter((p) => p.sourceId === included.id && p.through[0].sourceId === start[0])
        .map((p) => p.sourceId),
    );

    const table = await matrix.studyMatrix(studyId);
    expect(matrix.matrixCsv(table)).toContain('"paper","title","year","doi","P1"');
    expect(matrix.matrixLatex(table)).toContain("\\label{tab:citation-matrix}");
  });

  it("says which papers failed, and looks only those up again", async () => {
    web = {
      "Planning Agents Combined in the First Way": "down",
      "Planning Agents Combined in the Second Way": {
        citations: [record("A Later Paper That Builds on It")],
        problems: ["No index has its reference list. Go through it by hand."],
      },
    };
    const roundId = await round();
    let {
      rounds: [first],
    } = (await overview.snowballingOverview(studyId))!;
    expect(first.seeds).toEqual({ total: 2, done: 1, failed: 1 });
    expect(first.problems.map((p) => [p.failed, p.text]).sort()).toEqual([
      [false, "No index has its reference list. Go through it by hand."],
      [true, "No index answered."],
    ]);

    asked.length = 0;
    web["Planning Agents Combined in the First Way"] = {
      references: [record("A Later Paper That Builds on It")],
    };
    await (
      await rounds.continueRound(studyId, roundId)
    ).done;
    expect(asked).toHaveLength(1);
    ({
      rounds: [first],
    } = (await overview.snowballingOverview(studyId))!);
    expect([first.seeds.done, first.found]).toEqual([2, 1]);
    await expect(rounds.continueRound(studyId, roundId)).rejects.toThrow("has been looked up");
  });

  it("starts from included papers only, and takes back a round nobody has used", async () => {
    const kept = await prisma.source.findFirst({ where: { studyId, status: "PENDING" } });
    await expect(round({ sourceIds: [kept!.id] })).rejects.toThrow("included papers only");
    expect(
      rounds.roundSchema.safeParse({ sourceIds: start, backward: false, forward: false }).success,
    ).toBe(false);

    web["Planning Agents Combined in the First Way"] = {
      references: [record("A Reference to Be Taken Back")],
    };
    const roundId = await round();
    await rounds.removeRound(studyId, roundId);
    expect(await prisma.snowballRound.count({ where: { studyId } })).toBe(0);
    expect((await overview.snowballingOverview(studyId))!.starts).toHaveLength(2);

    const again = await round();
    await candidates.takeCandidates(studyId, again);
    await expect(rounds.removeRound(studyId, again)).rejects.toThrow("in the screening already");
  });
});
