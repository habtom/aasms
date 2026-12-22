// @vitest-environment node
/**
 * Which papers the tables and figures rest on, read from a real database. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Decision, SourceStatus } from "@prisma/client";
import { EXCLUDED_WHERE, INCLUDED_WHERE, isExcluded, isIncluded } from "@/lib/source-groups";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("the papers behind the analysis", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let analysis: typeof import("./index");
  let studyId: string;
  let allStates: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    analysis = await import("./index");
    const { SourceStatus } = await import("@prisma/client");
    const make = async () => (await prisma.study.create({ data: { title: "Analysis" } })).id;
    studyId = await make();
    allStates = await make();
    await prisma.source.createMany({
      data: (Object.keys(SourceStatus) as SourceStatus[]).flatMap((status) =>
        ([null, "INCLUDE", "EXCLUDE"] as (Decision | null)[]).map((finalDecision) => ({
          studyId: allStates,
          title: `${status} ${finalDecision}`,
          type: "PDF" as const,
          sourceCategory: "FORMAL" as const,
          status,
          finalDecision,
        })),
      ),
    });

    const facet = await prisma.facet.create({
      data: {
        studyId,
        name: "Domain",
        multiple: true,
        categories: { create: [{ name: "Robots" }, { name: '=HYPERLINK("x")' }] },
      },
      include: { categories: true },
    });
    const open = await prisma.facet.create({
      data: { studyId, name: "Concepts", type: "OPEN", order: 1 },
    });
    const [robots, odd] = facet.categories;
    const add = (
      title: string,
      status: SourceStatus,
      year: number,
      rows: { facetId: string; categoryId?: string; value?: string }[],
      outcome: "ASSIGNED" | "UNCLEAR" = "ASSIGNED",
    ) =>
      prisma.source.create({
        data: {
          studyId,
          title,
          type: "PDF",
          sourceCategory: "FORMAL",
          status,
          venue: "ICAPS",
          publicationDate: new Date(Date.UTC(year, 0, 1)),
          analysis: {
            create: {
              extractedText: "",
              inclusionRecommendation: true,
              inclusionReasoning: "",
              exclusionReasoning: "",
              confidenceScore: 1,
              inclusionCriteria: [],
              exclusionCriteria: [],
              classifications: { create: rows.map((r) => ({ ...r, confidence: 1 })) },
              facetResults: { create: [{ facetId: facet.id, outcome }] },
            },
          },
        },
      });
    await add("A", "CLASSIFIED", 2024, [
      { facetId: facet.id, categoryId: robots.id },
      { facetId: facet.id, categoryId: odd.id },
      { facetId: open.id, value: "Task planning" },
      { facetId: open.id, value: "task-planning" },
    ]);
    // Included by a person, without a final decision of its own
    await add("B", "INCLUDED", 2025, [{ facetId: open.id, value: "Task planning" }], "UNCLEAR");
    await add("Out", "EXCLUDED", 2020, [{ facetId: facet.id, categoryId: robots.id }]);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: { in: [studyId, allStates] } } });
    await prisma.$disconnect();
  });

  it("finds the same papers with a query as the pages find in their lists", async () => {
    const all = await prisma.source.findMany({ where: { studyId: allStates } });
    const titles = async (where: object) =>
      (await prisma.source.findMany({ where: { studyId: allStates, ...where } }))
        .map((s) => s.title)
        .sort();
    const of = (test: (s: (typeof all)[number]) => boolean) =>
      all
        .filter(test)
        .map((s) => s.title)
        .sort();
    expect(await titles(INCLUDED_WHERE)).toEqual(of(isIncluded));
    expect(await titles(EXCLUDED_WHERE)).toEqual(of(isExcluded));
    expect(of((s) => isIncluded(s) && isExcluded(s))).toEqual([]);
  });

  it("counts every included paper, whoever included it, and no excluded one", async () => {
    const map = await analysis.loadStudyMap(studyId);
    expect(map.papers.map((p) => [p.title, p.year])).toEqual([
      ["A", 2024],
      ["B", 2025],
    ]);
    const [domain, concepts] = map.facets;
    const domains = analysis.frequency(map, { type: "facet", facetId: domain.id });
    expect(domains).toMatchObject({ total: 1, without: 1 });
    // Two spellings of a concept are one, and a paper has it once
    const found = analysis.frequency(map, { type: "facet", facetId: concepts.id });
    expect(found.items).toMatchObject([{ label: "Task planning", count: 2 }]);
  });

  it("sums the study up and writes the mapping table", async () => {
    const stats = await analysis.getSummaryStats(studyId);
    expect(stats).toMatchObject({
      totalSources: 3,
      includedSources: 2,
      excludedSources: 1,
      classifiedSources: 2,
      yearRange: { min: 2024, max: 2025 },
      uniqueVenues: 1,
      topVenues: [{ name: "ICAPS", count: 2 }],
      facetCoverage: [
        { facetName: "Domain", classified: 1, unclassified: 1, coveragePercent: 50 },
        { facetName: "Concepts", classified: 2, coveragePercent: 100 },
      ],
    });
    const page = await analysis.getMappingTableData(studyId, { pageSize: 1, page: 2 });
    expect(page).toMatchObject({ total: 2, sources: [{ title: "B" }] });
    const csv = await analysis.generateMappingTableCsv(studyId);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"Robots; =HYPERLINK(""x"")"');
    // Why a paper has no category is told, not left blank
    expect(lines[2]).toContain('"(unclear)"');
  });
});
