// @vitest-environment node
/**
 * A small study from its search to its tables: the flow diagram, the method checklist, the
 * tables for the paper and the drafts of answers, all read from a real database. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { parseCsv } from "@/lib/csv";

const PROMPTS = [
  {
    step: "screening",
    fingerprint: "new222",
    prompts: [{ name: "One criterion", text: "Does the paper plan?" }],
  },
];

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("what a study reports", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let getStudyFlow: (typeof import("@/lib/services/analysis/flow-service"))["getStudyFlow"];
  let method: typeof import("@/lib/services/method/checklist");
  let tables: typeof import("./study-tables");
  let answers: typeof import("./rq-answers");
  let studyProgress: (typeof import("@/lib/services/study/progress-service"))["studyProgress"];
  let studyId: string;
  let questionId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    ({ getStudyFlow } = await import("@/lib/services/analysis/flow-service"));
    method = await import("@/lib/services/method/checklist");
    tables = await import("./study-tables");
    answers = await import("./rq-answers");
    ({ studyProgress } = await import("@/lib/services/study/progress-service"));

    const study = await prisma.study.create({
      data: {
        title: "Reporting",
        researchQuestions: { create: [{ question: "Which topics are there?", order: 0 }] },
        parameters: {
          create: {
            inclusionCriteria: {
              create: [{ criterion: "I1: Plans over a long horizon", order: 0 }],
            },
            exclusionCriteria: { create: [{ criterion: "E1: Secondary study", order: 0 }] },
          },
        },
        facets: {
          create: [
            {
              name: "Topic",
              multiple: true,
              categories: {
                create: [
                  { name: "Planning", description: "Plans", order: 0 },
                  { name: "R&D_100%", description: "Odd signs", order: 1 },
                ],
              },
            },
          ],
        },
        searchProtocolEntries: {
          create: [
            { database: "Scopus", searchString: "plan*", dateSearched: new Date("2026-09-01") },
            {
              database: "Scopus",
              searchString: "plan* AND llm",
              dateSearched: new Date("2026-09-08"),
            },
          ],
        },
      },
      include: { researchQuestions: true, facets: { include: { categories: true } } },
    });
    studyId = study.id;
    questionId = study.researchQuestions[0].id;
    const [topic] = study.facets;
    const [planning, odd] = topic.categories;
    await prisma.facetResearchQuestion.create({
      data: { facetId: topic.id, researchQuestionId: questionId },
    });
    const scopus = await prisma.importBatch.create({
      data: {
        studyId,
        databaseSource: "SCOPUS",
        fileName: "scopus.csv",
        totalRecords: 9,
        duplicates: 2,
        status: "COMPLETED",
      },
    });
    const snowball = await prisma.importBatch.create({
      data: { studyId, databaseSource: "SNOWBALLING", fileName: "Round 1", totalRecords: 1 },
    });

    const criteria = (met: boolean, secondary = false) => ({
      inclusionCriteria: [{ criterion: "I1: Plans over a long horizon", decision: met }],
      exclusionCriteria: [{ criterion: "E1: Secondary study", decision: secondary }],
    });
    const add = async (
      title: string,
      fields: Partial<Prisma.SourceUncheckedCreateInput>,
      analysis?: Partial<Prisma.SourceAnalysisUncheckedCreateWithoutSourceInput>,
    ) => {
      const { id } = await prisma.source.create({
        data: {
          studyId,
          title,
          type: "PDF",
          sourceCategory: "FORMAL",
          importBatchId: scopus.id,
          ...fields,
          ...(analysis && {
            analysis: {
              create: {
                extractedText: "",
                inclusionRecommendation: true,
                inclusionReasoning: "",
                exclusionReasoning: "",
                confidenceScore: 1,
                ...analysis,
              },
            },
          }),
        },
      });
      ids[title] = id;
    };
    const placed = (...categories: { id: string }[]) => ({
      ...criteria(true),
      classifications: {
        create: categories.map((c) => ({ facetId: topic.id, categoryId: c.id, confidence: 1 })),
      },
      facetResults: {
        create: [
          {
            facetId: topic.id,
            outcome: "ASSIGNED" as const,
            basis: "ABSTRACT" as const,
            quote: "we plan long tasks",
            quoteFound: true,
          },
        ],
      },
    });
    const year = (y: number) => new Date(Date.UTC(y, 0, 1));
    await add(
      "Alpha",
      {
        status: "CLASSIFIED",
        screeningVerdict: "INCLUDE",
        fullTextVerdict: "INCLUDE",
        authors: ["Grosvenor A.", "Z. He", "Yang, Hui"],
        publicationDate: year(2025),
        venue: "ICAPS",
        venueType: "CONFERENCE",
      },
      placed(planning, odd),
    );
    await add(
      "Beta",
      {
        status: "CLASSIFIED",
        importBatchId: snowball.id,
        screeningVerdict: "INCLUDE",
        fullTextVerdict: "INCLUDE",
        authors: ["Z. He"],
        publicationDate: year(2024),
        venueType: "JOURNAL",
      },
      placed(planning),
    );
    // Would have the key of Beta: he2024
    await add("Not screened", {
      status: "ANALYZING_INCLUSION",
      authors: ["He, Zhen"],
      publicationDate: year(2024),
    });
    await add(
      "Out by the tool",
      { status: "EXCLUDED", screeningVerdict: "EXCLUDE" },
      criteria(false),
    );
    await add("No PDF", { status: "PENDING", needsPdf: true, screeningVerdict: "INCLUDE" });
    await add(
      "Out on its text",
      { status: "EXCLUDED", screeningVerdict: "INCLUDE", fullTextVerdict: "EXCLUDE" },
      criteria(true, true),
    );
    await add("Out by a person", {
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
      screeningVerdict: "INCLUDE",
      hasPdf: true,
      storagePath: "a.pdf",
      personDecisions: {
        create: {
          fromStatus: "PENDING",
          toStatus: "EXCLUDED",
          stage: "FULL_TEXT",
          reason: "I1",
          note: "one step only",
        },
      },
    });
    // One record of the search was not taken into the study: 9 - 2 duplicates - 6 papers
    const round = await prisma.snowballRound.create({
      data: { studyId, number: 1, backward: true, forward: false, importBatchId: snowball.id },
    });
    await prisma.snowballSeed.create({
      data: { roundId: round.id, sourceId: ids.Alpha, lookedUpAt: new Date() },
    });
    await prisma.snowballCandidate.createMany({
      data: (["TAKEN", "KNOWN", "LEFT_OUT", "OPEN"] as const).map((state) => ({
        roundId: round.id,
        title: state,
        state,
        ...(state === "TAKEN" && { sourceId: ids.Beta }),
      })),
    });

    // Two people on the same papers, one of them different
    const decide = (rater: string, title: string, decision: "INCLUDE" | "EXCLUDE") =>
      prisma.referenceDecision.create({
        data: { studyId, sourceId: ids[title], rater, decision },
      });
    for (const rater of ["Ada", "Ben"]) {
      await decide(rater, "Alpha", "INCLUDE");
      await decide(rater, "Out by the tool", "EXCLUDE");
    }
    await decide("Ada", "Out on its text", "INCLUDE");
    await decide("Ben", "Out on its text", "EXCLUDE");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: studyId } });
    await prisma.$disconnect();
  });

  it("follows every paper from the search to the study", async () => {
    const flow = await getStudyFlow(studyId);
    expect(flow.main).toMatchObject({
      identified: [{ label: "Scopus", records: 9 }],
      duplicates: 2,
      removed: 1,
      waiting: 1,
      screened: 5,
      outOnAbstract: { papers: 1, byTool: 1, byPerson: 0 },
      sought: 4,
      textMissing: 1,
      assessed: 3,
      outOnText: { papers: 2, byTool: 1, byPerson: 1 },
      included: 1,
    });
    expect(flow.others).toMatchObject({
      identified: [{ label: "Snowballing", records: 4 }],
      open: 1,
      duplicates: 1,
      removed: 1,
      screened: 1,
      included: 1,
    });
    expect(flow).toMatchObject({ included: 2, classified: 2 });
    expect(flow.reasons.map((r) => [r.reason.label, r.onAbstract, r.onText])).toEqual([
      ["I1", 1, 1],
      ["E1", 0, 1],
    ]);
  });

  it("shows the same counts among the steps on the overview", async () => {
    const steps = (await studyProgress(studyId))!;
    expect(Object.fromEntries(steps.map((s) => [s.key, [s.state, s.detail]]))).toMatchObject({
      collect: ["done", "7 papers without duplicates"],
      pilot: ["done", "Ada and Ben decided on up to 3 papers on their own"],
      abstract: ["active", "6 of 7 papers decided"],
      fullText: ["active", "4 of 5 papers decided, 2 included, 1 without a PDF"],
      snowball: ["active", "1 round, the last one still open"],
      classify: ["done", "2 of 2 papers classified"],
      results: ["done", "The map of 2 papers"],
    });
    expect(await studyProgress("nowhere")).toBeNull();
  });

  it("ticks what the data show, and lets a person correct it", async () => {
    const before = (await method.methodChecklist(studyId))!;
    const taken = before.actions.filter((a) => a.taken).map((a) => a.key);
    expect(taken).toEqual([
      "questions",
      "snowballing",
      "database",
      "iterate",
      "objective-criteria",
      "second-reviewer",
      "extraction-criteria",
      "obscure",
      "venue-type",
    ]);
    const evidence = (key: string) => before.actions.find((a) => a.key === key)!.evidence;
    expect(evidence("iterate")).toBe("2 search strings for Scopus");
    expect(evidence("second-reviewer")).toBe(
      "Ada and Ben on 3 papers; 0 of 1 disagreements discussed",
    );
    expect(before.ratio).toBeCloseTo(9 / 26);

    await method.saveMethodNote(studyId, "audience", { done: true, note: "Two engineers" }, null);
    await method.saveMethodNote(studyId, "obscure", { done: false }, null);
    await method.saveMethodNote(studyId, "validity:theoretical", { note: "One person" }, null);
    expect(await method.saveMethodNote(studyId, "nonsense", { done: true }, null)).toBeNull();
    const after = (await method.methodChecklist(studyId))!;
    const state = (key: string) => after.actions.find((a) => a.key === key)!;
    expect(state("audience")).toMatchObject({ taken: true, note: "Two engineers" });
    expect(state("obscure")).toMatchObject({ taken: false, said: false });
    expect(state("validity")).toMatchObject({ taken: true });
    // Handed back to the data
    await method.saveMethodNote(studyId, "obscure", { done: null }, null);
    expect((await method.methodChecklist(studyId))!.taken).toBe(11);
  });

  it("fills the tables of a paper, with a citation for every paper", async () => {
    const all = await tables.studyTables(studyId);
    const table = (id: string) => all.find((t) => t.id === id)!.table;
    // Nothing to show: no known papers and no runs of the models
    expect(all.map((t) => t.id)).not.toContain("known-papers");
    expect(all.map((t) => t.id)).not.toContain("runs");
    expect(table("papers").rows.map((r) => [r[0], r[2]])).toEqual([
      ["P1", "Alpha"],
      ["P2", "Beta"],
    ]);
    expect(table("papers").rows[0][1]).toEqual({
      text: "Grosvenor et al. 2025",
      tex: "Grosvenor et al. 2025~\\cite{grosvenor2025}",
    });
    expect(table("map").rows[0][2]).toBe("Planning; R&D_100%");
    // Alpha is in both categories, so its words are no example for either
    expect(table("scheme").rows).toEqual([
      [
        "Topic",
        "Planning",
        "Plans",
        {
          text: '"we plan long tasks" (He 2024)',
          tex: "``we plan long tasks'' (He 2024~\\cite{he2024})",
        },
      ],
      ["", "R&D_100%", "Odd signs", ""],
    ]);
    expect(table("borderline").rows.map((r) => [r[1], r[2]])).toEqual([
      ["Out by a person", "I1: one step only"],
      ["Out on its text", "E1"],
    ]);
    expect(table("agreement").rows[0].slice(0, 5)).toEqual([
      "Title and abstract screening",
      "Ada, Ben",
      3,
      "67%",
      "0.40",
    ]);
    // The tool against each of them, with one more exclusion of Ben's passed on
    expect(table("measured").rows).toEqual([
      [
        "Ada",
        "the tool",
        3,
        "2 of 2 (100.0%)",
        "34.2% to 100.0%",
        "0 of 1 (0.0%)",
        "0.0% to 79.3%",
        "1.00",
      ],
      [
        "Ben",
        "the tool",
        3,
        "1 of 1 (100.0%)",
        "20.7% to 100.0%",
        "1 of 2 (50.0%)",
        "9.5% to 90.5%",
        "0.40",
      ],
    ]);
    const facet = all.find((t) => t.id.startsWith("facet-"))!;
    expect(facet.table.rows).toEqual([
      ["Planning", 2, "100.0"],
      ["R&D_100%", 1, "50.0"],
    ]);
    expect(facet.table.note).toContain("more than one category");
  });

  it("gives every table a label of its own, also a facet that is called like one of them", async () => {
    const { id } = await prisma.facet.create({
      data: { studyId, name: "Venue type", categories: { create: [{ name: "Journal" }] } },
    });
    const labels = (await tables.studyTables(studyId)).map((t) => t.table.label);
    await prisma.facet.delete({ where: { id } });
    expect(labels).toContain("venue-type");
    expect(labels).toContain("venue-type-2");
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("cites every paper by its key in the file of references, whichever papers that holds", async () => {
    const { GET } = await import("@/app/api/studies/[id]/sources/export/route");
    const references = async (filter: string) => {
      const response = await GET(
        new NextRequest(`http://localhost/export?format=bibtex&filter=${filter}`),
        { params: Promise.resolve({ id: studyId }) },
      );
      const entries = (await response.text()).matchAll(/@\w+\{([^,]+),\n  title = \{\{(.*?)\}\}/g);
      return Object.fromEntries([...entries].map(([, key, title]) => [title, key]));
    };
    const all = await references("all");
    expect(all).toMatchObject({
      Alpha: "grosvenor2025",
      Beta: "he2024",
      "Not screened": "he2024b",
    });
    expect(await references("included")).toEqual({ Alpha: "grosvenor2025", Beta: "he2024" });

    const cited = (await tables.studyTables(studyId))
      .filter((t) => ["papers", "borderline"].includes(t.id))
      .flatMap((t) => t.table.rows.map((row) => row.slice(t.id === "papers" ? 1 : 0)));
    expect(cited).toHaveLength(4);
    for (const [citation, title] of cited) {
      expect((citation as { tex: string }).tex).toContain(`\\cite{${all[String(title)]}}`);
    }
  });

  it("goes into a package that others can check, without abstracts and names", async () => {
    const { GET } = await import("@/app/api/studies/[id]/replication-package/route");
    const ask = (query = "") =>
      GET(new NextRequest(`http://localhost/package${query}`), {
        params: Promise.resolve({ id: studyId }),
      });
    const unpacked = async (query?: string) => {
      const response = await ask(query);
      expect(response.headers.get("content-disposition")).toMatch(
        /replication-package-reporting-\d{4}-\d\d-\d\d\.zip/,
      );
      const zip = await JSZip.loadAsync(await response.arrayBuffer());
      const paths = Object.keys(zip.files).filter((path) => !zip.files[path].dir);
      return Object.fromEntries(
        await Promise.all(paths.map(async (p) => [p, await zip.file(p)!.async("string")] as const)),
      );
    };
    const rowsOf = (csv: string) => {
      const [head, ...rows] = parseCsv(csv);
      return rows.map((row) => Object.fromEntries(row.map((cell, i) => [head[i], cell])));
    };

    await prisma.source.update({
      where: { id: ids.Beta },
      data: {
        abstract: "Words of the publisher",
        hasPdf: true,
        storagePath: "studies/s/sources/beta.pdf",
        metadataExtension: { pdfRetrieval: { status: "retrieved", provider: "openalex" } },
        bibtex: "@article{he2024,\n title = {Beta},\n abstract = {Words of the publisher}\n}",
      },
    });
    await prisma.referenceDecision.updateMany({
      where: { studyId, rater: "Ben", sourceId: ids["Out on its text"] },
      data: { note: "Ada sees this otherwise" },
    });
    const run = await prisma.screeningRun.create({
      data: {
        studyId,
        stage: "SCREENING",
        trigger: "import",
        startedBy: "Ada",
        paperCount: 7,
        criteria: {},
        config: { promptFingerprint: "old111", models: [{ provider: "openai", model: "gpt-x" }] },
      },
    });
    // The study fixed the set-up of that run, and a later run had a cheaper model
    await prisma.fixedSetup.create({
      data: {
        studyId,
        runId: run.id,
        config: run.config!,
        criteria: run.criteria!,
        fixedBy: "Ben",
        note: "measured against Ada",
      },
    });
    await prisma.screeningRun.create({
      data: {
        studyId,
        stage: "SCREENING",
        trigger: "again",
        paperCount: 7,
        criteria: {},
        config: { promptFingerprint: "old111", models: [{ provider: "openai", model: "gpt-y" }] },
        startedAt: new Date(Date.now() + 60_000),
      },
    });
    // A vote with the reply it was read from, and one from before replies were kept
    const voted = await prisma.sourceAnalysis.findFirstOrThrow({
      where: { sourceId: ids.Alpha },
    });
    const vote = {
      analysisId: voted.id,
      criterionType: "INCLUSION" as const,
      criterionIndex: 0,
      criterionText: "I1: Plans",
      stage: "SCREENING" as const,
      decision: true,
      confidence: 0.9,
      quote: "we plan long tasks",
    };
    const reply = '{"quote": "we plan long tasks", "answer": "yes", "confidence": 0.9}';
    await prisma.analysisVote.createMany({
      data: [
        {
          ...vote,
          provider: "openai",
          model: "gpt-x",
          served: "gpt-x-2026-11-20",
          reply,
          createdAt: new Date("2026-12-23T10:00:00Z"),
        },
        {
          ...vote,
          provider: "claude",
          model: "claude-x",
          createdAt: new Date("2026-12-23T10:00:01Z"),
        },
      ],
    });
    vi.stubGlobal("fetch", async () => Response.json({ steps: PROMPTS }));
    const files = await unpacked();

    // The README lists every file, with names one can read, and the columns of the records
    expect(files["tables/topic.csv"]).toContain("Planning");
    const readme = files["README.md"];
    for (const path of Object.keys(files)) if (path !== "README.md") expect(readme).toContain(path);
    expect(readme).toContain("### decisions.csv");
    expect(readme).toContain("| included | 2 |");
    expect(readme).toContain("(old111) used an earlier wording");
    expect(files["prompts/screening.md"]).toContain("Does the paper plan?");

    // The steps and reasons are those of the flow diagram
    const papers = rowsOf(files["papers.csv"]);
    const flow = await getStudyFlow(studyId);
    const at = (step: string) => papers.filter((p) => p.step === step);
    expect(papers).toHaveLength(8 - 1);
    expect(at("included")).toHaveLength(flow.included);
    expect(at("excluded on title and abstract")).toHaveLength(flow.main.outOnAbstract.papers);
    expect(
      at("excluded on the full text")
        .map((p) => [p.title, p.reasons])
        .sort(),
    ).toEqual([
      ["Out by a person", "I1"],
      ["Out on its text", "E1"],
    ]);
    expect(papers.find((p) => p.title === "Beta")).toMatchObject({
      paper: "he2024",
      number: "P2",
      found_by: "snowballing, round 1",
      text_from: "openalex",
      last_word: "tool",
    });
    expect(rowsOf(files["classification.csv"])[0]).toMatchObject({
      paper: "grosvenor2025",
      facet: "Topic",
      categories: "Planning; R&D_100%",
      quote: "we plan long tasks",
      quote_found: "yes",
    });
    // What a model wrote is there as it came, beside what was read from it
    expect(
      rowsOf(files["votes.csv"]).map((v) => [v.model, v.answered_by, v.vote, v.reply]),
    ).toEqual([
      ["gpt-x", "gpt-x-2026-11-20", "yes", reply],
      ["claude-x", "", "yes", ""],
    ]);
    expect(readme).toContain("| reply | The reply as the model wrote it");
    // One key for a paper, in every file
    const known = new Set(
      [...files["references.bib"].matchAll(/@\w+\{([^,]+),/g)].map((m) => m[1]),
    );
    expect(known.size).toBe(papers.length);
    for (const [path, content] of Object.entries(files)) {
      if (!path.endsWith(".csv")) continue;
      for (const row of rowsOf(content)) if (row.paper) expect(known).toContain(row.paper);
    }

    // The same person is called the same everywhere, and nobody by name
    const everything = Object.values(files).join("\n");
    expect(everything).not.toContain("Words of the publisher");
    expect(everything).not.toMatch(/\b(Ada|Ben)\b/);
    const readings = rowsOf(files["decisions.csv"]).filter((d) => d.kind === "reading");
    expect(readings).toHaveLength(6);
    expect(readings.find((d) => d.note)).toMatchObject({
      person: "Reviewer 2",
      decision: "exclude",
      note: "Reviewer 1 sees this otherwise",
    });
    expect(files["tables/agreement.csv"]).toContain("Reviewer 1, Reviewer 2");
    expect(JSON.parse(files["runs.json"])[0]).toMatchObject({ startedBy: "Reviewer 1" });

    // Which set-up was fixed, and how every screening stands to it
    expect(rowsOf(files["fixed-setups.csv"])).toMatchObject([
      {
        run: run.id,
        models: "gpt-x",
        prompts: "old111",
        note: "measured against Reviewer 1",
        person: "Reviewer 2",
        until: "",
      },
    ]);
    expect(
      JSON.parse(files["runs.json"]).map((r: { fixedSetup: unknown }) => r.fixedSetup),
    ).toMatchObject([
      { state: "fixed", differences: [] },
      {
        state: "differs",
        differences: [{ what: "Model of OpenAI", fixed: "gpt-x", here: "gpt-y" }],
      },
    ]);
    expect(readme.replace(/\s+/g, " ")).toContain(
      "(fixed-setups.csv). 1 screening of titles and abstracts ran with that set-up, 1 with another one;",
    );

    const named = await unpacked("?names=1");
    expect(named["decisions.csv"]).toContain("Ada sees this otherwise");
    expect(named["tables/agreement.csv"]).toContain("Ada, Ben");

    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const without = await ask();
    expect(without.status).toBe(502);
    expect((await without.json()).error).toContain("would lack the prompts");
    await prisma.fixedSetup.deleteMany({ where: { studyId } });
    await prisma.screeningRun.deleteMany({ where: { studyId } });
    await prisma.analysisVote.deleteMany({ where: { analysisId: voted.id } });
  });

  it("drafts the answers from the counts, and says when they are outdated", async () => {
    const asked: { included: number; questions: { tables: { rows: unknown[] }[] }[] }[] = [];
    const reply = (extra: object) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: RequestInit) => {
          asked.push(JSON.parse(String(init.body)));
          return Response.json({ answers: [{ id: questionId, ...extra }] });
        }),
      );
    expect(await answers.storedAnswers(studyId)).toMatchObject({ answers: null, classified: true });

    reply({ error: "no usable reply" });
    await expect(answers.draftAnswers(studyId)).rejects.toThrow("Nothing was changed");
    expect(await answers.storedAnswers(studyId)).toMatchObject({ answers: null });

    reply({
      answer: "Planning comes up in 2 papers, as in [P2].",
      findings: ["Together 3 papers."],
      limits: [],
      papers: ["P2"],
      unknown_papers: [],
      unknown_numbers: ["3"],
    });
    const drafted = await answers.draftAnswers(studyId);
    expect(asked.at(-1)).toMatchObject({
      included: 2,
      questions: [
        {
          tables: [
            {
              name: "Topic",
              n: 2,
              several: true,
              rows: [
                {
                  name: "Planning",
                  count: 2,
                  examples: [
                    { paper: "P1", quote: "we plan long tasks" },
                    { paper: "P2", quote: "we plan long tasks" },
                  ],
                },
                { name: "R&D_100%", count: 1 },
              ],
            },
          ],
        },
      ],
    });
    expect(drafted.answers![0]).toMatchObject({
      papers: { P2: ids.Beta },
      unknownNumbers: ["3"],
      facets: ["Topic"],
      linked: true,
    });
    expect(drafted.outdated).toBe(false);

    // A paper that sorts before the others moves their numbers, and changes the counts
    await prisma.source.update({
      where: { id: ids["No PDF"] },
      data: { title: "Aaa", status: "INCLUDED", finalDecision: "INCLUDE" },
    });
    const later = await answers.storedAnswers(studyId);
    expect(later.outdated).toBe(true);
    expect(later.answers![0].answer).toBe("Planning comes up in 2 papers, as in [P3].");
    expect(later.answers![0].papers).toEqual({ P3: ids.Beta });
  });
});
