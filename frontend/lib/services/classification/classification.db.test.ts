// @vitest-environment node
/**
 * Classifying papers, checking the answers and classifying a sample a second time, on a
 * real database and with a python service that answers from a script. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import type { ServiceResult } from "./types";

const url = process.env.TEST_DATABASE_URL;

/** What the python service answers on a facet, by facet name; the rest is filled in. */
type Script = Record<string, Partial<ServiceResult>>;

describe.skipIf(!url)("classification", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let run: typeof import("./run");
  let papers: typeof import("./paper-facets");
  let overview: typeof import("./overview");
  let reference: typeof import("./reference");
  let studyId: string;
  const facet: Record<string, string> = {};
  const category: Record<string, string> = {};
  const paper: Record<string, string> = {};
  let script: Script = {};
  const asked: { sourceId: string; facets: string[]; body: Record<string, unknown> }[] = [];

  const config = {
    version: { commit: "abc1234", committed_at: null, local_changes: false },
    mode: "all_facets",
    voting: false,
    models: [{ provider: "fake", model: "fake", temperature: 0, price: { input: 1, output: 2 } }],
    prompt_fingerprint: "f1",
    test_mode: true,
    concurrency: 2,
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    run = await import("./run");
    papers = await import("./paper-facets");
    overview = await import("./overview");
    reference = await import("./reference");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.includes("classification-config")) return Response.json(config);
        if (input.includes("classification-estimate")) {
          return Response.json({ papers: 0, models: [], minutes: { low: 0, mid: 0, high: 0 } });
        }
        const body = JSON.parse(String(init?.body));
        const facets = body.studyParameters.classification_schema as {
          id: string;
          name: string;
        }[];
        asked.push({ sourceId: body.sourceId, facets: facets.map((f) => f.name), body });
        return Response.json({
          classifications: facets.map((f) => ({
            facetId: f.id,
            facetName: f.name,
            outcome: "UNCLEAR",
            categoryIds: [],
            keywords: [],
            quote: "",
            quoteFound: null,
            reasoning: "",
            suggestion: "",
            confidence: 0.9,
            basis: "ABSTRACT",
            review: null,
            models: ["fake"],
            answers: [],
            conditions: [],
            ...script[f.name],
          })),
          usage: [
            { provider: "fake", model: "fake", calls: 1, input_tokens: 100, output_tokens: 10 },
          ],
        });
      }),
    );

    const study = await prisma.study.create({
      data: {
        title: "Classifying",
        researchQuestions: { create: [{ question: "Which planners?", order: 0 }] },
      },
    });
    studyId = study.id;
    const make = async (
      name: string,
      data: { type?: "OPEN"; multiple?: boolean; metadataField?: string; standardKey?: string },
      categories: { name: string; standardKey?: string }[] = [],
    ) => {
      const created = await prisma.facet.create({
        data: {
          studyId,
          name,
          order: Object.keys(facet).length,
          ...data,
          categories: { create: categories.map((c, order) => ({ ...c, order })) },
        },
        include: { categories: true },
      });
      facet[name] = created.id;
      for (const c of created.categories) category[c.name] = c.id;
    };
    await make("Domain", {}, [{ name: "Robots" }, { name: "Web" }]);
    await make("Mechanism", { multiple: true }, [{ name: "Search" }, { name: "Verifier" }]);
    await make("Concepts", { type: "OPEN" });
    await make("Year", { metadataField: "publicationDate" }, [{ name: "2024" }, { name: "2025" }]);
    await make("Research type", { standardKey: "research-type" }, [
      { name: "Evaluation research", standardKey: "evaluation" },
      { name: "Validation research", standardKey: "validation" },
    ]);
    for (const [title, status, verdict] of [
      ["included", "INCLUDED", "INCLUDE"],
      ["second", "INCLUDED", "INCLUDE"],
      ["kept", "PENDING", "INCLUDE"],
      ["out", "EXCLUDED", "EXCLUDE"],
      ["open", "NEEDS_REVIEW", "REVIEW"],
    ] as const) {
      paper[title] = (
        await prisma.source.create({
          data: {
            studyId,
            title,
            abstract: "A planner for robots.",
            type: "PDF",
            sourceCategory: "FORMAL",
            status,
            screeningVerdict: verdict,
            publicationDate: new Date(Date.UTC(2024, 0, 1)),
          },
        })
      ).id;
    }
  });

  afterEach(() => {
    asked.length = 0;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: studyId } });
    await prisma.$disconnect();
  });

  const options = (more = {}) => run.runOptionsSchema.parse({ depth: "abstract", ...more });
  const of = async (title: string, name: string) =>
    (await papers.paperFacets(studyId, paper[title]))!.facets.find((f) => f.facet.name === name)!;
  const change = (
    title: string,
    name: string,
    body: import("./paper-facets").FacetChange,
    by: string | null = null,
  ) => papers.changeFacet(studyId, paper[title], facet[name], body, by);

  it("classifies the included papers only, on every facet, and records the run", async () => {
    script = {
      Domain: { outcome: "ASSIGNED", categoryIds: [category.Robots], quote: "for robots" },
      Mechanism: {
        outcome: "ASSIGNED",
        categoryIds: [category.Search, category.Verifier],
        review: "low_confidence",
      },
      Concepts: {
        outcome: "ASSIGNED",
        keywords: [
          { keyword: "Task planning", quote: "A planner", quoteFound: true, models: ["fake"] },
          { keyword: "task  planning", quote: "", quoteFound: null, models: ["fake"] },
        ],
      },
      "Research type": { outcome: "NONE_FITS", review: "none_fits" },
    };
    const started = await run.startClassification(studyId, options());
    expect(started.papers).toBe(2);
    await expect(run.startClassification(studyId, options())).rejects.toMatchObject({
      status: 409,
    });
    await started.done;

    expect(asked.map((a) => a.sourceId).sort()).toEqual([paper.included, paper.second].sort());
    // The year comes from the record; no model is asked for it
    expect(asked[0].facets).toEqual(["Domain", "Mechanism", "Concepts", "Research type"]);
    expect(asked[0].body).toMatchObject({
      studyParameters: { research_questions: ["Which planners?"] },
      options: { depth: "abstract", voting: false },
    });

    const domain = await of("included", "Domain");
    expect(domain.result).toMatchObject({ outcome: "ASSIGNED", quote: "for robots" });
    expect(domain.categoryIds).toEqual([category.Robots]);
    expect((await of("included", "Mechanism")).categoryIds.sort()).toEqual(
      [category.Search, category.Verifier].sort(),
    );
    expect((await of("included", "Year")).categoryIds).toEqual([category["2024"]]);
    // Two spellings of a concept are one
    expect((await of("included", "Concepts")).concepts).toMatchObject([
      { keyword: "Task planning", quote: "A planner", quoteFound: true },
    ]);

    const record = await prisma.screeningRun.findUniqueOrThrow({ where: { id: started.runId } });
    expect(record).toMatchObject({
      stage: "CLASSIFICATION",
      status: "FINISHED",
      paperCount: 2,
      needsReview: 2,
      failed: 0,
      serviceCommit: "abc1234",
    });
    expect(record.usage).toMatchObject([{ model: "fake", calls: 2, input_tokens: 200 }]);
    const included = await prisma.source.findUniqueOrThrow({ where: { id: paper.included } });
    expect(included).toMatchObject({ status: "CLASSIFIED", finalDecision: null });
    const page = (await overview.classificationOverview(studyId))!;
    expect(page.groups).toMatchObject({
      included: { papers: 2, classified: 2, missing: 0 },
      kept: { papers: 1, classified: 0, missing: 1 },
    });
    expect(page.facets[0]).toMatchObject({ done: 2, papersIn: { [category.Robots]: 2 } });
    expect(page.facets[2]).toMatchObject({ codes: 1, codesToPlace: 1 });
    expect(page.toCheck).toBe(4);
  });

  it("asks only what is missing, or what was asked with other words", async () => {
    await expect(run.startClassification(studyId, options())).rejects.toThrow(/has a result/);
    await prisma.facetCategory.update({
      where: { id: category.Web },
      data: { description: "Web sites and apps" },
    });
    await expect(run.startClassification(studyId, options())).rejects.toThrow(/has a result/);
    const again = await run.startClassification(studyId, options({ redo: "outdated" }));
    await again.done;
    expect(asked.map((a) => a.facets)).toEqual([["Domain"], ["Domain"]]);
    expect((await of("included", "Domain")).result?.outdated).toBe(false);
  });

  it("classifies a kept paper for a pilot of the scheme without including it", async () => {
    const started = await run.startClassification(studyId, options({ papers: "kept" }));
    expect(started.papers).toBe(1);
    await started.done;
    const kept = await prisma.source.findUniqueOrThrow({ where: { id: paper.kept } });
    expect(kept.status).toBe("PENDING");
    expect((await of("kept", "Domain")).categoryIds).toEqual([category.Robots]);
  });

  it("keeps what a person set or confirmed, whatever later runs say", async () => {
    await change("included", "Domain", {
      action: "set",
      outcome: "ASSIGNED",
      categoryIds: [category.Web],
      note: "It drives a browser",
    });
    await change("included", "Mechanism", { action: "confirm" }, "0000-0001");
    script = {
      Domain: { outcome: "ASSIGNED", categoryIds: [category.Robots] },
      Mechanism: { outcome: "NOT_APPLICABLE" },
      Concepts: { outcome: "NOT_APPLICABLE" },
      "Research type": { outcome: "UNCLEAR", review: "unclear" },
    };
    const again = await run.startClassification(studyId, options({ redo: "all" }));
    await again.done;

    const domain = await of("included", "Domain");
    expect(domain.categoryIds).toEqual([category.Web]);
    expect(domain.result).toMatchObject({
      isManual: true,
      note: "It drives a browser",
      details: { tool: { outcome: "ASSIGNED", categoryIds: [category.Robots] } },
    });
    const mechanism = await of("included", "Mechanism");
    expect(mechanism.categoryIds).toHaveLength(2);
    expect(mechanism.result).toMatchObject({ isManual: false, checkedBy: "0000-0001" });
    // The other paper follows the new run
    expect((await of("second", "Mechanism")).result?.outcome).toBe("NOT_APPLICABLE");
    expect((await of("second", "Mechanism")).categoryIds).toEqual([]);

    await change("included", "Domain", { action: "release" });
    expect(await of("included", "Domain")).toMatchObject({
      categoryIds: [category.Robots],
      result: { isManual: false, outcome: "ASSIGNED", checkedAt: null },
    });
  });

  it("derives a person's research type from the conditions, and refuses nonsense", async () => {
    await change("included", "Research type", {
      action: "set",
      outcome: "ASSIGNED",
      conditions: { practice: false, empirical: true, opinion: false },
    });
    expect((await of("included", "Research type")).categoryIds).toEqual([
      category["Validation research"],
    ]);
    // No category for a solution proposal in this scheme
    await expect(
      change("included", "Research type", {
        action: "set",
        outcome: "ASSIGNED",
        conditions: { novel: true, empirical: false, opinion: false },
      }),
    ).rejects.toThrow(/no category for "solution"/);
    await expect(
      change("included", "Domain", {
        action: "set",
        outcome: "ASSIGNED",
        categoryIds: [category.Robots, category.Web],
      }),
    ).rejects.toThrow(/one category/);
    await expect(
      change("included", "Domain", {
        action: "set",
        outcome: "ASSIGNED",
        categoryIds: [category.Search],
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("lets a person change the concepts of a paper, and codes them", async () => {
    await change("second", "Concepts", {
      action: "set",
      outcome: "ASSIGNED",
      concepts: [{ keyword: "Behaviour trees" }, { keyword: "Task planning", quote: "A planner" }],
    });
    const coded = await prisma.facetCategory.create({
      data: { facetId: facet.Concepts, name: "Control structures" },
    });
    await prisma.$transaction(async (tx) => {
      await tx.facet.update({ where: { id: facet.Concepts }, data: { type: "OPEN_CODED" } });
      await tx.facetKeywordMapping.create({
        data: {
          facetId: facet.Concepts,
          keyword: "behaviour-trees",
          categoryId: coded.id,
          status: "APPROVED",
        },
      });
      const { rebuildAssignments } = await import("./assignments");
      await rebuildAssignments(tx, { id: facet.Concepts, type: "OPEN_CODED" });
    });
    const concepts = await of("second", "Concepts");
    expect(concepts.categoryIds).toEqual([coded.id]);
    expect(concepts.concepts).toMatchObject([
      { keyword: "Behaviour trees", isManual: true, categoryId: coded.id },
      { keyword: "Task planning", isManual: true, categoryId: null },
    ]);
    const rows = await prisma.classification.findMany({ where: { facetId: facet.Concepts } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rawValue: "Behaviour trees", autoAssigned: true });
  });

  it("does not lose earlier answers when the models fail", async () => {
    script = Object.fromEntries(
      ["Domain", "Mechanism", "Concepts", "Research type"].map((name) => [
        name,
        { outcome: "FAILED" as const, review: "failed" },
      ]),
    );
    const again = await run.startClassification(studyId, options({ redo: "all" }));
    await again.done;
    const record = await prisma.screeningRun.findUniqueOrThrow({ where: { id: again.runId } });
    expect(record).toMatchObject({ failed: 2, included: 0, needsReview: 0 });
    expect((await of("second", "Domain")).result).toMatchObject({ outcome: "ASSIGNED" });
  });

  it("compares a second person's answers on a random sample with the study's", async () => {
    const set = await reference.createClassificationSet(studyId, { size: 10, seed: 3 }, null);
    expect(set).toMatchObject({ name: "All included papers", population: 2 });
    const own = (await reference.classificationSetFor(studyId, set.id, "Rita"))!;
    // Only facets whose categories a person can choose
    expect(own.facets.map((f) => f.name)).toEqual([
      "Domain",
      "Mechanism",
      "Concepts",
      "Research type",
    ]);
    expect(own.papers.every((p) => p.answers.length === 0)).toBe(true);
    for (const [title, domain] of [
      ["included", category.Robots],
      ["second", category.Web],
    ]) {
      await reference.saveReference(
        studyId,
        {
          sourceId: paper[title],
          rater: "Rita",
          seconds: 40,
          answers: [
            { facetId: facet.Domain, outcome: "ASSIGNED", categoryIds: [domain] },
            {
              facetId: facet.Mechanism,
              outcome: "ASSIGNED",
              categoryIds: [category.Search, category.Verifier],
            },
          ],
        },
        null,
      );
    }
    const agreement = await reference.classificationAgreement(studyId, "Rita", reference.STUDY);
    const [domain, mechanism] = agreement;
    expect(domain).toMatchObject({ name: "Domain", papers: 2, same: 1 });
    expect(domain.differences).toEqual([
      { sourceId: paper.second, title: "second", first: "Web", second: "Robots" },
    ]);
    expect(mechanism).toMatchObject({ papers: 2, same: 1, kappa: null });
    expect(mechanism.pooled).not.toBeNull();
    const sets = await reference.classificationSets(studyId);
    expect(sets.sets[0].progress).toEqual([{ rater: "Rita", done: 2 }]);
    await expect(
      reference.saveReference(
        studyId,
        { sourceId: paper.second, rater: reference.STUDY, answers: [] },
        null,
      ),
    ).rejects.toThrow(/another name/);
  });
});
