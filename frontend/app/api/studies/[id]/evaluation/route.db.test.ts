// @vitest-environment node
/**
 * The comparison with a person, by run, against a real database. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import type { ScreeningResult } from "@/lib/screening-outcome";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("GET /api/studies/[id]/evaluation", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let save: (typeof import("@/lib/api-utils/screening-persistence"))["saveScreeningResult"];
  let GET: (typeof import("./route"))["GET"];
  let studyId: string;
  /** Records a screening with these votes, as the app does. */
  let screen: (
    wording: string,
    votes: Record<string, (boolean | null)[]>,
    record?: Record<string, unknown>,
  ) => Promise<void>;
  const runs: string[] = [];
  const papers: Record<string, string> = {};

  const get = (query = "") =>
    GET(new NextRequest(`http://localhost:3000/api/studies/${studyId}/evaluation${query}`), {
      params: Promise.resolve({ id: studyId }),
    });

  /** A screening result with the votes of three models on I1: true, false or null (unclear). */
  const result = (votes: (boolean | null)[], criterion: string): ScreeningResult => {
    const yes = votes.filter((v) => v === true).length;
    const no = votes.filter((v) => v === false).length;
    const met = yes >= 2 ? true : no >= 2 ? false : null;
    return {
      is_relevant: met === true,
      needs_review: met === null,
      confidence: 0.8,
      reasoning: "",
      inclusion_criteria: [
        {
          criterion,
          decision: met === true,
          undecided: met === null,
          voting_details: {
            votes: votes.map((decision, i) => ({
              provider: ["claude", "openai", "gemini"][i],
              model: `m${i}`,
              decision,
              confidence: 0.8,
              reasoning: "because",
              quote: i === 0 ? "a plan" : "",
              quote_found: i === 0 ? false : null,
            })),
          },
        },
      ],
      exclusion_criteria: [],
      voting_enabled: true,
      voting_summary: {},
    };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    ({ saveScreeningResult: save } = await import("@/lib/api-utils/screening-persistence"));
    ({ GET } = await import("./route"));

    const study = await prisma.study.create({ data: { title: "Pilot" } });
    studyId = study.id;
    for (const title of ["A", "B", "C", "D"]) {
      const source = await prisma.source.create({
        data: { studyId, title: `Paper ${title}`, type: "PDF", sourceCategory: "FORMAL" },
      });
      papers[title] = source.id;
    }
    screen = async (wording, votes, record = {}) => {
      const run = await prisma.screeningRun.create({
        data: {
          studyId,
          stage: "SCREENING",
          trigger: runs.length === 0 ? "import" : "again",
          paperCount: Object.keys(votes).length,
          criteria: { inclusionCriteria: [wording], exclusionCriteria: [] },
          config: {
            voting: true,
            promptFingerprint: "abc",
            models: [{ provider: "x", model: "m" }],
          },
          startedAt: new Date(Date.UTC(2027, 0, 5 + runs.length)),
          ...record,
        },
      });
      runs.push(run.id);
      for (const [title, cast] of Object.entries(votes)) {
        await save({ id: papers[title], importBatchId: null }, result(cast, wording), run.id);
      }
    };
    // The first wording loses B; the second keeps it and leaves C open
    await screen("Plans", {
      A: [true, true, true],
      B: [false, false, true],
      C: [false, false, false],
    });
    await screen("Plans or acts", {
      A: [true, true, true],
      B: [true, true, null],
      C: [null, null, false],
    });
    await prisma.referenceDecision.createMany({
      data: [
        { studyId, sourceId: papers.A, rater: "Marc", decision: "INCLUDE" },
        { studyId, sourceId: papers.B, rater: "Marc", decision: "UNCERTAIN", reason: "I1" },
        { studyId, sourceId: papers.C, rater: "Marc", decision: "EXCLUDE" },
        { studyId, sourceId: papers.D, rater: "Marc", decision: "EXCLUDE" },
      ],
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: studyId } });
    await prisma.$disconnect();
  });

  it("measures the current verdicts and every run on record", async () => {
    const body = await (await get()).json();
    expect(body.raters).toEqual([{ rater: "Marc", count: 4 }]);
    expect(body.runId).toBeNull();
    // Uncertain papers count as passed on by the person
    expect(body.evaluation).toMatchObject({
      compared: 3,
      notScreened: 1,
      recall: { count: 2, total: 2 },
      passedOnOfExcluded: { count: 1, total: 1 },
    });
    expect(body.runs.map((r: { wording: number }) => r.wording)).toEqual([2, 1]);
    expect(
      body.runs.map(
        (r: { evaluation: { recall: { count: number } } }) => r.evaluation.recall.count,
      ),
    ).toEqual([2, 1]);
    // Paper D was in no run: it does not count against one
    expect(body.runs[1].evaluation).toMatchObject({ compared: 3, notScreened: 0 });
    expect(body.differences).toMatchObject([
      { title: "Paper C", kind: "extra", tool: "REVIEW", criteria: [{ label: "I1", open: true }] },
    ]);
  });

  it("says what each model alone would have decided", async () => {
    const [first, , third] = (await (await get()).json()).models;
    expect(first).toMatchObject({
      model: "m0",
      votes: 3,
      unclear: 1,
      evaluation: { recall: { count: 2, total: 2 }, passedOnOfExcluded: { count: 1, total: 1 } },
    });
    expect(third).toMatchObject({
      model: "m2",
      evaluation: { recall: { count: 2, total: 2 }, passedOnOfExcluded: { count: 0, total: 1 } },
    });
    // With the first wording the vote lost paper B, which this model alone would have kept
    const earlier = (await (await get(`?run=${runs[0]}`)).json()).models;
    expect(earlier[2]).toMatchObject({
      compared: 3,
      against: 1,
      evaluation: { recall: { count: 2, total: 2 } },
    });
  });

  it("gives the calibration as a table for the paper", async () => {
    const { studyTables } = await import("@/lib/services/paper/study-tables");
    const { table } = (await studyTables(studyId)).find((t) => t.id === "measured")!;
    expect(table.rows.map((r) => [r[0], r[1], r[2], r[3], r[5]])).toEqual([
      ["Marc", "vote of all models", 3, "2 of 2 (100.0%)", "1 of 1 (100.0%)"],
      [null, "m0 alone", 3, "2 of 2 (100.0%)", "1 of 1 (100.0%)"],
      [null, "m1 alone", 3, "2 of 2 (100.0%)", "1 of 1 (100.0%)"],
      [null, "m2 alone", 3, "2 of 2 (100.0%)", "0 of 1 (0.0%)"],
    ]);
  });

  it("keeps to the title and abstract when the full text has been screened since", async () => {
    const where = { sourceId: papers.C };
    const before = await prisma.sourceAnalysis.findUniqueOrThrow({ where });
    const inclusionCriteria = [{ criterion: "On the full text", fulfilled: true }];
    await prisma.sourceAnalysis.update({ where, data: { inclusionCriteria } });
    const body = await (await get()).json();
    expect(body.differences).toMatchObject([
      { title: "Paper C", criteria: [{ label: "I1", text: "Plans or acts", open: true }] },
    ]);
    expect(body.models).toHaveLength(3);
    await prisma.sourceAnalysis.update({
      where,
      data: { inclusionCriteria: before.inclusionCriteria ?? [] },
    });
  });

  it("shows an earlier run with its own differences and wording", async () => {
    const body = await (await get(`?rater=Marc&run=${runs[0]}`)).json();
    expect(body.runId).toBe(runs[0]);
    expect(body.differences).toEqual([
      expect.objectContaining({
        title: "Paper B",
        kind: "missed",
        person: "UNCERTAIN",
        reason: "I1",
        tool: "EXCLUDE",
        criteria: [{ type: "inclusion", label: "I1", text: "Plans", open: false }],
      }),
    ]);
  });

  it("keeps the votes of both runs, the later ones current", async () => {
    const votes = await prisma.analysisVote.findMany({
      where: { analysis: { sourceId: papers.B } },
      select: { runId: true, superseded: true, criterionText: true },
    });
    expect(votes).toHaveLength(6);
    expect(votes.filter((v) => v.superseded).every((v) => v.runId === runs[0])).toBe(true);
    expect(votes.filter((v) => !v.superseded).every((v) => v.runId === runs[1])).toBe(true);
  });

  it("gives one CSV row per paper, for the run asked for", async () => {
    const response = await get(`?rater=Marc&download=1&run=${runs[0]}`);
    expect(response.headers.get("Content-Disposition")).toContain("screening-vs-Marc.csv");
    const lines = (await response.text()).trim().split("\r\n");
    expect(lines).toHaveLength(5);
    expect(lines[2]).toContain('"UNCERTAIN","I1","","EXCLUDE","no","no","I1: Plans"');
    expect(lines[4]).toContain('"NOT_SCREENED"');
  });

  it("writes the comparison as a text for the protocol", async () => {
    await prisma.referenceDecision.updateMany({
      where: { sourceId: papers.C, rater: "Marc" },
      data: { differenceCause: "AMBIGUOUS", differenceNote: "acts | without a plan" },
    });
    const text = await (await get("?rater=Marc&report=1")).text();
    expect(text).toContain("# Screening compared with Marc: Pilot");
    expect(text).toContain("tool passed on too): 100.0% (2 of 2;");
    expect(text).toContain("- **I1.** Plans or acts");
    expect(text).toContain("Votes: 9, of which 3 unclear (33.3%) and 0 failed (0.0%); 3 quotes");
    expect(text).toContain("- The criterion can be read both ways: 1");
    expect(text).toContain("| Paper C |  | Excluded | left for review | I1 (open) |");
    expect(text).toContain("acts \\| without a plan |");
    expect(text).toMatch(/\| m2 alone \| 100\.0% \(2 of 2; .* \| 0 of 1 \| 1 of 3 \| 0 of 3 \|/);
    expect(text).not.toContain("\u2014");
  });

  it("says in the text how the screening stands to the set-up the study fixed", async () => {
    const report = async () => (await (await get("?rater=Marc&report=1")).text()).split("\n");
    const about = (lines: string[]) => lines.filter((l) => l.includes("ixed"));
    expect(about(await report())).toEqual([]);

    const fixed = (await prisma.screeningRun.findUniqueOrThrow({ where: { id: runs[1] } }))!;
    const fix = await prisma.fixedSetup.create({
      data: {
        studyId,
        runId: fixed.id,
        config: fixed.config!,
        criteria: fixed.criteria!,
        createdAt: new Date(Date.UTC(2027, 0, 7)),
      },
    });
    expect(about(await report())).toEqual([
      "- Fixed set-up: the set-up of this run was fixed for the study on 2027-01-07. Every other screening of titles and abstracts is compared with it",
    ]);
    // The first run, with the earlier wording, led up to it
    const earlier = (await (await get(`?rater=Marc&report=1&run=${runs[0]}`)).text()).split("\n");
    const at = earlier.indexOf(
      "- Fixed set-up: this run differs from the set-up fixed for the study on 2027-01-07:",
    );
    expect(earlier[at + 1]).toBe(
      "  - Criterion I1: \u201cPlans\u201d (fixed: \u201cPlans or acts\u201d)",
    );
    await prisma.fixedSetup.delete({ where: { id: fix.id } });
  });

  it("names the votes that failed in the text", async () => {
    await prisma.analysisVote.updateMany({
      where: { runId: runs[1], model: "m2", analysis: { sourceId: papers.B } },
      data: { error: "the model declined to answer (frontier_llm)" },
    });
    const text = await (await get("?rater=Marc&report=1")).text();
    expect(text).toContain("and 1 failed (11.1%)");
    expect(text).toContain(
      "  - m2: 1 of 3 votes failed, on 1 paper: the model declined to answer (frontier_llm) (1)",
    );
  });

  it("takes a screening that stopped and was taken up again as one", async () => {
    const problem = "OpenAI answers no more: the account has no credit left.";
    const judged = { paperCount: 3, included: 1, excluded: 1 };
    const yes = [true, true, true];
    await screen("Acts", { A: yes, B: [false, false, true] }, { ...judged, problem });
    await screen("Acts", { C: yes }, { trigger: "resume", paperCount: 1, included: 1 });

    // Whichever of its parts is asked for
    const body = await (await get(`?rater=Marc&run=${runs[3]}`)).json();
    expect(body.runs).toHaveLength(3);
    expect(body.runs[0]).toMatchObject({
      id: runs[2],
      parts: [runs[2], runs[3]],
      wording: 3,
      evaluation: { compared: 3, recall: { count: 1, total: 2 } },
    });
    expect(body.evaluation).toEqual(body.runs[0].evaluation);
    const csv = await (await get(`?rater=Marc&download=1&run=${runs[2]}`)).text();
    expect(csv.match(/"NOT_SCREENED"/g)).toHaveLength(1);

    const text = await (await get("?rater=Marc&report=1")).text();
    expect(text).toContain("| 2027-01-07 00:00 UTC (in 2 parts) | 3 | 3 |");
    expect(text).toContain("- Papers: 3 (2 kept, 0 left for review, 1 excluded, 0 not screened)");
    expect(text).toContain("with the same models, prompts and criteria, 2 runs in all:");
    expect(text).toContain(`  - 2027-01-07 00:00 UTC: 2 papers; ${problem}`);
    expect(text).toContain("  - 2027-01-08 00:00 UTC: 1 papers\n");
    expect(text).toContain("- Votes: 9, of which 0 unclear");

    const { studyTables } = await import("@/lib/services/paper/study-tables");
    const { table } = (await studyTables(studyId)).find((t) => t.id === "runs")!;
    expect(table.rows.at(-1)?.slice(0, 3)).toEqual(["2027-01-07", "Title and abstract, again", 3]);
  });
});

it.skipIf(url)("needs a database", () => {});
