// @vitest-environment node
/**
 * Runs the SQL of the exclusion reasons against a real database. Only when
 * TEST_DATABASE_URL is set (the "Database migrations" job of the CI sets it to its
 * migrated database); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Prisma } from "@prisma/client";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("exclusion reasons on a database", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let loadExclusionReasons: (typeof import("./exclusion-reasons"))["loadExclusionReasons"];
  const studyIds: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    ({ loadExclusionReasons } = await import("./exclusion-reasons"));
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: { in: studyIds } } });
    await prisma.$disconnect();
  });

  it("reads each excluded paper's first excluding criterion from its stored analysis", async () => {
    const study = await prisma.study.create({
      data: {
        title: "Exclusion reasons check",
        parameters: {
          create: {
            inclusionCriteria: {
              create: [
                { criterion: "Long-horizon planning", order: 0 },
                { criterion: "Peer reviewed", order: 1 },
              ],
            },
            exclusionCriteria: { create: [{ criterion: "Secondary study", order: 0 }] },
          },
        },
      },
    });
    studyIds.push(study.id);

    const paper = (
      title: string,
      fields: Pick<Prisma.SourceUncheckedCreateInput, "status" | "finalDecision">,
      analysis?: {
        inclusionCriteria: Prisma.InputJsonValue;
        exclusionCriteria: Prisma.InputJsonValue;
      },
    ) =>
      prisma.source.create({
        data: {
          studyId: study.id,
          title,
          type: "PDF",
          sourceCategory: "FORMAL",
          ...fields,
          ...(analysis
            ? {
                analysis: {
                  create: {
                    extractedText: "",
                    inclusionRecommendation: false,
                    inclusionReasoning: "",
                    exclusionReasoning: "",
                    confidenceScore: 0.9,
                    ...analysis,
                  },
                },
              }
            : {}),
        },
      });

    // As the screening stores criteria (decision), with votes and an undecided one
    await paper(
      "Fails I2, meets E1",
      { status: "EXCLUDED" },
      {
        inclusionCriteria: [
          { criterion: "Long-horizon planning", decision: false, undecided: true },
          {
            criterion: "Peer reviewed",
            decision: false,
            voting_details: { votes: [{ provider: "claude", decision: false }] },
          },
        ],
        exclusionCriteria: [{ criterion: "Secondary study", decision: true }],
      },
    );
    // As the full-text analysis stores them (fulfilled)
    const failsFirst = await paper(
      "Fails I1",
      { status: "EXCLUDED", finalDecision: "EXCLUDE" },
      {
        inclusionCriteria: [
          { criterion: "Long-horizon planning", fulfilled: false },
          { criterion: "Peer reviewed", fulfilled: true },
        ],
        exclusionCriteria: [{ criterion: "Secondary study", fulfilled: false }],
      },
    );
    // Excluded by a person, without an analysis
    const byPerson = await paper("By a person", { status: "EXCLUDED" });
    await prisma.personDecision.create({
      data: { sourceId: byPerson.id, fromStatus: "PENDING", toStatus: "EXCLUDED" },
    });
    // Not excluded: not counted
    await paper("Kept", { status: "PENDING" }, { inclusionCriteria: [], exclusionCriteria: [] });

    const reasonsOf = await loadExclusionReasons(study.id);
    const { excluded, reasons } = reasonsOf(null);

    expect(excluded).toBe(3);
    expect(reasons.map((r) => [r.key, r.papers, r.excludedBy])).toEqual([
      ["I1", 1, 1],
      ["I2", 1, 1],
      ["E1", 0, 1],
      ["person", 1, 1],
    ]);
    // Of some papers only, under the same keys
    expect(reasonsOf([failsFirst.id]).reasons.map((r) => [r.key, r.papers])).toEqual([["I1", 1]]);
  });
});
