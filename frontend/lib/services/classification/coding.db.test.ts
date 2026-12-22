// @vitest-environment node
/**
 * Coding the concepts of an open facet and changing the scheme, on a real database. Only
 * when TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import type { CodingState, CodingStep } from "./coding";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("coding and changing the scheme", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let coding: typeof import("./coding");
  let editing: typeof import("./facet-editing");
  let changes: typeof import("./changes");
  let studyId: string;
  let facetId: string;
  let papers: string[] = [];
  let reply: Record<string, unknown> = {};
  const asked: Record<string, any>[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    coding = await import("./coding");
    editing = await import("./facet-editing");
    changes = await import("./changes");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        asked.push(JSON.parse(String(init?.body)));
        return Response.json(reply);
      }),
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (prisma) await prisma.$disconnect();
  });

  // A fresh study each time: twelve papers with one to three concepts
  beforeEach(async () => {
    asked.length = 0;
    if (studyId) await prisma.study.deleteMany({ where: { id: studyId } });
    const study = await prisma.study.create({
      data: {
        title: "Coding",
        researchQuestions: { create: [{ question: "Which planners?", order: 0 }] },
        facets: { create: [{ name: "Topic", description: "About what?", type: "OPEN" }] },
      },
      include: { facets: true },
    });
    studyId = study.id;
    facetId = study.facets[0].id;
    papers = [];
    for (let i = 0; i < 12; i++) {
      const concepts = [
        "Task planning",
        ...(i % 2 ? ["PDDL"] : []),
        ...(i === 3 ? ["task-planning", "Web pages"] : []),
        ...(i === 11 ? ["Behaviour trees"] : []),
      ];
      const paper = await prisma.source.create({
        data: {
          studyId,
          title: `Paper ${i}`,
          type: "PDF",
          sourceCategory: "FORMAL",
          status: "CLASSIFIED",
          uploadedAt: new Date(Date.UTC(2026, 0, i + 1)),
          analysis: {
            create: {
              extractedText: "",
              inclusionRecommendation: true,
              inclusionReasoning: "",
              exclusionReasoning: "",
              confidenceScore: 1,
              inclusionCriteria: [],
              exclusionCriteria: [],
              facetResults: { create: [{ facetId, outcome: "ASSIGNED" }] },
              facetKeywords: {
                create: concepts.map((keyword) => ({
                  facetId,
                  keyword,
                  evidence: i === 0 ? "we plan tasks" : null,
                  quoteFound: i === 0 ? true : null,
                })),
              },
            },
          },
        },
      });
      papers.push(paper.id);
    }
  });

  const state = () => coding.codingState(studyId, facetId);
  const step = async (s: CodingStep) => {
    await coding.codingStep(studyId, facetId, s, "0000-0001");
    return state();
  };
  const code = (s: CodingState, key: string) => s.codes.find((c) => c.key === key)!;
  const named = (s: CodingState, name: string) => s.categories.find((c) => c.name === name)!;
  /** Papers per category, as every table and figure counts them */
  const assigned = async () => {
    const { frequency, loadStudyMap } = await import("@/lib/services/analysis");
    const map = await loadStudyMap(studyId);
    return Object.fromEntries(
      frequency(map, { type: "facet", facetId }).items.map((i) => [i.label, i.count]),
    );
  };

  it("lists each concept once, with its papers, and shows whether new ones still come", async () => {
    const s = await state();
    expect(s.codes.map((c) => [c.label, c.papers.length, c.state])).toEqual([
      ["Task planning", 12, "open"],
      ["PDDL", 6, "open"],
      ["Behaviour trees", 1, "open"],
      ["Web pages", 1, "open"],
    ]);
    expect(code(s, "task planning")).toMatchObject({
      spellings: ["Task planning", "task-planning"],
      papers: expect.arrayContaining([
        expect.objectContaining({ title: "Paper 0", quote: "we plan tasks" }),
      ]),
    });
    // Three concepts in the first ten papers, one more in the last two
    expect(s.saturation).toEqual([
      { papers: 10, fresh: 3 },
      { papers: 12, fresh: 1 },
    ]);
  });

  it("codes, and every paper stands in its categories at once", async () => {
    let s = await step({
      step: "create",
      name: "Symbolic",
      description: "Searches over symbols",
      codes: ["pddl", "task planning"],
    });
    expect(named(s, "Symbolic")).toMatchObject({ papers: 12, codes: 2 });
    expect(await assigned()).toEqual({ Symbolic: 12 });
    // The codebook shows what the category means in the words of a paper
    const { examplesOf } = await import("@/lib/services/paper/codebook");
    expect((await examplesOf(studyId)).get(named(s, "Symbolic").id)).toMatchObject({
      words: "we plan tasks",
      concept: "Task planning",
      paper: { title: "Paper 0" },
    });
    s = await step({ step: "create", name: "Reactive" });
    s = await step({
      step: "place",
      codes: ["behaviour trees"],
      categoryId: named(s, "Reactive").id,
    });
    s = await step({ step: "discard", codes: ["web pages"], reason: "Not about planning" });
    expect(await assigned()).toEqual({ Symbolic: 12, Reactive: 1 });
    expect(code(s, "web pages").state).toBe("discarded");
    // A category from some of the concepts of another: a split
    s = await step({ step: "create", name: "Formal languages", codes: ["pddl"] });
    expect(await assigned()).toEqual({ Symbolic: 12, "Formal languages": 6, Reactive: 1 });
    s = await step({
      step: "merge",
      from: named(s, "Reactive").id,
      into: named(s, "Symbolic").id,
      reason: "Too few papers",
    });
    expect(await assigned()).toEqual({ Symbolic: 12, "Formal languages": 6 });
    s = await step({ step: "remove", id: named(s, "Formal languages").id });
    expect(code(s, "pddl").state).toBe("open");
    expect(s.history.map((h) => h.summary)).toEqual([
      'Category "Formal languages" removed; its concept is open again',
      '"Reactive" merged into "Symbolic"',
      'New category "Formal languages" with "PDDL"',
      '"Web pages" discarded',
      '"Behaviour trees" placed in "Reactive"',
      'New category "Reactive"',
      'New category "Symbolic" with "PDDL", "Task planning"',
    ]);
    expect(s.history[1]).toMatchObject({ reason: "Too few papers", by: "0000-0001" });
  });

  it("undoes step by step, back to the uncoded concepts", async () => {
    let s = await step({ step: "create", name: "A", codes: ["pddl"] });
    const a = named(s, "A").id;
    await step({ step: "create", name: "B", codes: ["task planning"] });
    s = await step({ step: "edit", id: a, name: "Planning languages" });
    s = await step({ step: "merge", from: named(s, "B").id, into: a });
    expect(await assigned()).toEqual({ "Planning languages": 12 });
    s = await step({ step: "undo" });
    expect(await assigned()).toEqual({ "Planning languages": 6, B: 12 });
    s = await step({ step: "undo" });
    expect(s.categories.map((c) => c.name)).toEqual(["A", "B"]);
    // The category is the same one as before, not a copy
    expect(named(s, "A").id).toBe(a);
    s = await step({ step: "undo" });
    s = await step({ step: "undo" });
    expect(s.categories).toEqual([]);
    expect(s.canUndo).toBe(false);
    expect(await assigned()).toMatchObject({ "Task planning": 12, PDDL: 6 });
    await expect(step({ step: "undo" })).rejects.toThrow(/nothing to undo/);
    expect(s.history.every((h) => h.undoneAt)).toBe(true);
  });

  it("keeps a model's suggestions apart until a person accepts them", async () => {
    let s = await step({ step: "create", name: "Symbolic", codes: ["pddl"] });
    const symbolic = named(s, "Symbolic").id;
    reply = {
      suggestions: [
        { key: "task planning", categoryId: symbolic, newCategory: null, reason: "It searches" },
        { key: "behaviour trees", categoryId: null, newCategory: "Reactive", reason: "It reacts" },
        { key: "web pages", categoryId: null, newCategory: null, reason: "" },
      ],
      newCategories: [{ name: "Reactive", description: "Reacts to events" }],
      model: "gpt-5",
    };
    await coding.suggestPlaces(studyId, facetId, null);
    // Only what is open is asked about, with the categories there are
    expect(asked[0].codes.map((c: { key: string }) => c.key)).toEqual([
      "task planning",
      "behaviour trees",
      "web pages",
    ]);
    expect(asked[0]).toMatchObject({
      research_questions: ["Which planners?"],
      categories: [{ id: symbolic, name: "Symbolic" }],
    });
    s = await state();
    expect(await assigned()).toEqual({ Symbolic: 6 });
    expect(code(s, "behaviour trees")).toMatchObject({
      state: "open",
      suggestion: { name: "Reactive", isNew: true, definition: "Reacts to events" },
    });
    expect(code(s, "web pages").suggestion).toBeNull();
    s = await step({ step: "accept", codes: ["behaviour trees", "task planning"] });
    expect(await assigned()).toEqual({ Symbolic: 12, Reactive: 1 });
    expect(named(s, "Reactive").description).toBe("Reacts to events");
    expect(s.history[0].summary).toBe(
      '2 suggested places accepted, with the new category "Reactive"',
    );
    await expect(step({ step: "accept", codes: ["web pages"] })).rejects.toMatchObject({
      status: 409,
    });
    // An undo takes the suggestion back into waiting
    s = await step({ step: "undo" });
    expect(code(s, "behaviour trees").suggestion).toMatchObject({ name: "Reactive" });
  });

  it("refuses what no longer fits", async () => {
    const s = await step({ step: "create", name: "Symbolic" });
    await expect(step({ step: "create", name: "symbolic" })).rejects.toThrow(/already/);
    await expect(
      step({ step: "place", codes: ["never seen"], categoryId: s.categories[0].id }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(step({ step: "remove", id: "gone" })).rejects.toMatchObject({ status: 409 });
    // Nothing of a refused step is left behind
    expect((await state()).history).toHaveLength(1);
  });

  describe("the scheme", () => {
    const input = (over = {}) =>
      editing.facetInputSchema.parse({
        name: "Domain",
        kind: "one",
        categories: [{ name: "Robots" }, { name: "Web" }, { name: "Games" }],
        ...over,
      });
    const domain = async () =>
      (await editing.listFacets(studyId)).find((f) => f.name.startsWith("Domain"))!;
    const classify = async (name: string, ...at: number[]) => {
      const facet = await domain();
      const { facetVersion } = await import("./scheme");
      for (const i of at) {
        const analysis = await prisma.sourceAnalysis.findUniqueOrThrow({
          where: { sourceId: papers[i] },
        });
        await prisma.classification.create({
          data: {
            analysisId: analysis.id,
            facetId: facet.id,
            categoryId: facet.categories.find((c) => c.name === name)!.id,
            confidence: 1,
          },
        });
        await prisma.facetResult.upsert({
          where: { analysisId_facetId: { analysisId: analysis.id, facetId: facet.id } },
          update: {},
          create: {
            analysisId: analysis.id,
            facetId: facet.id,
            outcome: "ASSIGNED",
            facetVersion: facetVersion(facet),
          },
        });
      }
    };

    it("changes a facet without losing papers, and asks before some would be lost", async () => {
      await editing.saveFacet(studyId, null, input());
      const facet = await domain();
      await classify("Robots", 0, 1);
      await classify("Web", 2);
      const [robots, web, games] = facet.categories;
      // Two categories swap their names, one goes that nobody is in
      await editing.saveFacet(
        studyId,
        facet.id,
        input({
          name: "Domains",
          categories: [
            { id: robots.id, name: "Web" },
            { id: web.id, name: "Robots", description: "Physical ones" },
          ],
        }),
      );
      expect((await domain()).categories.map((c) => [c.id, c.name])).toEqual([
        [robots.id, "Web"],
        [web.id, "Robots"],
      ]);
      expect((await changes.schemeChanges(studyId))[0].summary).toBe(
        '"Domain" is now called "Domains"; removed "Games"; "Robots" is now "Web"; ' +
          '"Web" is now "Robots"; new definition of "Robots"',
      );
      expect(games.name).toBe("Games");

      const without = input({ name: "Domains", categories: [{ id: web.id, name: "Robots" }] });
      await expect(editing.saveFacet(studyId, facet.id, without)).rejects.toMatchObject({
        status: 409,
        papers: 2,
      });
      expect((await domain()).categories).toHaveLength(2);
      await editing.saveFacet(studyId, facet.id, without, { force: true });
      // The two papers are open again on this facet, the third keeps its answer
      expect(await prisma.facetResult.count({ where: { facetId: facet.id } })).toBe(1);
    });

    it("merges two categories, and the answers stay valid", async () => {
      await editing.saveFacet(studyId, null, input({ kind: "several" }));
      const facet = await domain();
      await classify("Robots", 0, 1);
      await classify("Web", 1, 2);
      const [robots, web] = facet.categories;
      await editing.mergeCategories(
        studyId,
        facet.id,
        { from: web.id, into: robots.id, reason: "Overlap" },
        null,
      );
      const rows = await prisma.classification.findMany({ where: { facetId: facet.id } });
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => r.categoryId === robots.id)).toBe(true);
      const { facetVersion } = await import("./scheme");
      const results = await prisma.facetResult.findMany({ where: { facetId: facet.id } });
      expect(results.every((r) => r.facetVersion === facetVersion(facet))).toBe(false);
      expect(new Set(results.map((r) => r.facetVersion))).toEqual(
        new Set([facetVersion((await domain()) as never)]),
      );
      expect((await changes.schemeChanges(studyId))[0]).toMatchObject({
        summary: '"Web" merged into "Robots" (1 paper moved)',
        reason: "Overlap",
      });
    });

    it("asks before a facet with results changes its kind or goes", async () => {
      await editing.saveFacet(studyId, null, input());
      const facet = await domain();
      await classify("Robots", 0);
      const concepts = input({ kind: "concepts", categories: [] });
      await expect(editing.saveFacet(studyId, facet.id, concepts)).rejects.toMatchObject({
        papers: 1,
      });
      await editing.saveFacet(studyId, facet.id, concepts, { force: true });
      expect(await domain()).toMatchObject({ type: "OPEN", kind: "concepts", categories: [] });
      await editing.deleteFacet(studyId, facet.id);
      expect((await editing.listFacets(studyId)).map((f) => f.name)).toEqual(["Topic"]);
      const [last] = await changes.schemeChanges(studyId);
      expect(last).toMatchObject({ facetId: null, summary: 'Facet "Domain" removed' });
      await expect(editing.deleteFacet(studyId, facetId)).rejects.toMatchObject({ papers: 12 });
    });

    it("refuses two categories with one name", async () => {
      await expect(
        editing.saveFacet(
          studyId,
          null,
          input({ categories: [{ name: "Robots" }, { name: "robots" }] }),
        ),
      ).rejects.toThrow(/Two categories/);
    });
  });
});
