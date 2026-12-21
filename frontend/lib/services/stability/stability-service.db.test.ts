// @vitest-environment node
/**
 * Draws a stability check and reports it against a real database. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("stability checks on a database", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let service: typeof import("./stability-service");
  const studyIds: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    service = await import("./stability-service");
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: { in: studyIds } } });
    await prisma.$disconnect();
  });

  it("draws from screened papers whose screening analysis is still stored", async () => {
    const study = await prisma.study.create({
      data: {
        title: "Stability check",
        parameters: {
          create: { inclusionCriteria: { create: [{ criterion: "Planning", order: 0 }] } },
        },
      },
    });
    studyIds.push(study.id);
    const run = await prisma.screeningRun.create({
      data: {
        studyId: study.id,
        stage: "SCREENING",
        trigger: "import",
        paperCount: 3,
        criteria: {},
        config: { mode: "per_criterion", voting: true, promptFingerprint: "abc", models: [] },
      },
    });

    const paper = async (
      title: string,
      verdict: "INCLUDE" | "EXCLUDE" | null,
      fullText = false,
    ) => {
      const source = await prisma.source.create({
        data: {
          studyId: study.id,
          title,
          type: "PDF",
          sourceCategory: "FORMAL",
          status: verdict === "EXCLUDE" ? "EXCLUDED" : "PENDING",
          screeningVerdict: verdict,
          analysis: {
            create: {
              extractedText: "",
              inclusionRecommendation: verdict === "INCLUDE",
              inclusionReasoning: "",
              exclusionReasoning: "",
              confidenceScore: 0.9,
              inclusionCriteria: [{ criterion: "Planning", decision: verdict === "INCLUDE" }],
              exclusionCriteria: [],
            },
          },
        },
        include: { analysis: true },
      });
      await prisma.analysisVote.create({
        data: {
          analysisId: source.analysis!.id,
          criterionType: "INCLUSION",
          criterionIndex: 0,
          criterionText: "Planning",
          provider: "claude",
          model: "m",
          decision: verdict === "INCLUDE",
          confidence: 0.9,
          stage: fullText ? "FULL_TEXT" : "SCREENING",
          runId: run.id,
        },
      });
      return source.id;
    };
    const kept = await paper("Kept", "INCLUDE");
    const excluded = await paper("Excluded", "EXCLUDE");
    await paper("Analyzed at full text", "INCLUDE", true);
    await paper("Not screened", null);

    expect((await service.stabilityCandidates(study.id)).map((c) => c.id).sort()).toEqual(
      [kept, excluded].sort(),
    );

    const check = await service.createStabilityCheck(study.id, 10, null, 1234);
    expect(check.sampleSize).toBe(2);

    const overview = await service.stabilityOverview(study.id);
    expect(overview.check).toMatchObject({
      id: check.id,
      seed: 1234,
      status: "DRAWN",
      passedOnPopulation: 1,
      excludedPopulation: 1,
    });
    expect(overview.report).toMatchObject({ sample: 2, screened: 0, waiting: 2 });
    expect(overview.toScreen.sort()).toEqual([kept, excluded].sort());
  });
});
