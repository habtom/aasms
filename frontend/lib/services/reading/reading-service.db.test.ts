// @vitest-environment node
/**
 * Reading papers in the app and comparing two reviewers, on a real database. Only when
 * TEST_DATABASE_URL is set (the CI's database job); otherwise skipped.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("reading papers", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let service: typeof import("./reading-service");
  let studyId: string;
  const ids: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    service = await import("./reading-service");
    const study = await prisma.study.create({
      data: {
        title: "Reading",
        parameters: {
          create: {
            inclusionCriteria: { create: [{ criterion: "Plans", order: 0 }] },
            exclusionCriteria: { create: [{ criterion: "EC3: A survey", order: 0 }] },
          },
        },
      },
    });
    studyId = study.id;
    for (let i = 0; i < 6; i++) {
      const paper = await prisma.source.create({
        data: {
          studyId,
          title: `Paper ${i}`,
          type: "PDF",
          sourceCategory: "FORMAL",
          status: i === 0 ? "NEEDS_REVIEW" : "PENDING",
          screeningVerdict: i === 0 ? "REVIEW" : "INCLUDE",
        },
      });
      ids.push(paper.id);
    }
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.study.deleteMany({ where: { id: studyId } });
    await prisma.$disconnect();
  });

  it("draws the same sample in the same order from the same seed", async () => {
    const a = await service.createReviewSet(studyId, { size: 4, seed: 7 }, null);
    const b = await service.createReviewSet(studyId, { size: 4, seed: 7 }, null);
    const order = async (id: string) =>
      (await service.reviewSetFor(studyId, id, "Rita"))!.papers.map((p) => p.id);
    expect(a.name).toBe("Sample of 4");
    expect(await order(a.id)).toEqual(await order(b.id));
    const all = await service.createReviewSet(studyId, {}, null);
    expect(all).toMatchObject({ name: "All papers", population: 6 });
    expect((await order(all.id)).sort()).toEqual([...ids].sort());
  });

  it("shows a reviewer their own decisions only, and adds up the time spent", async () => {
    const set = await service.createReviewSet(studyId, {}, null);
    const save = (
      rater: string,
      i: number,
      decision: "INCLUDE" | "UNCERTAIN" | "EXCLUDE",
      reason?: string,
    ) =>
      service.saveReviewerDecision(
        studyId,
        { sourceId: ids[i], rater, decision, reason, seconds: 10.4 },
        null,
      );
    // Rita: include, uncertain, exclude, exclude, include; Karl: include, exclude, exclude, include, uncertain
    await save("Rita", 1, "INCLUDE");
    await save("Rita", 2, "UNCERTAIN");
    await save("Rita", 3, "EXCLUDE", "I1");
    await save("Rita", 4, "EXCLUDE", "EC3");
    await save("Rita", 5, "INCLUDE");
    await save("Karl", 1, "INCLUDE");
    await save("Karl", 2, "EXCLUDE", "I1");
    await save("Karl", 3, "EXCLUDE", "EC3");
    await save("Karl", 4, "INCLUDE");
    await save("Karl", 5, "UNCERTAIN");
    // A second look at the paper
    await save("Rita", 3, "EXCLUDE", "I1");

    const rita = (await service.reviewSetFor(studyId, set.id, "Rita"))!;
    expect(rita.papers.find((p) => p.id === ids[3])).toMatchObject({
      decision: "EXCLUDE",
      reason: "I1",
      seconds: 20,
    });
    expect(rita.papers.find((p) => p.id === ids[0])!.decision).toBeNull();
    expect(
      (await service.reviewSetFor(studyId, set.id, "Nobody"))!.papers.every((p) => !p.decision),
    ).toBe(true);
    await expect(
      service.saveReviewerDecision(
        studyId,
        { sourceId: "x", rater: "Rita", decision: "INCLUDE" },
        null,
      ),
    ).rejects.toMatchObject({ status: 404 });

    const overview = (await service.readingOverview(studyId))!;
    expect(overview.openIds).toEqual([ids[0]]);
    expect(overview.criteria.map((c) => c.label)).toEqual(["I1", "EC3"]);
    expect(overview.sets.at(-1)!.progress).toEqual([
      { rater: "Karl", done: 5 },
      { rater: "Rita", done: 5 },
    ]);
  });

  it("compares two reviewers and lets a consensus settle a disagreement", async () => {
    const before = await service.reviewerAgreement(studyId, "Rita", "Karl");
    expect(before.agreement.pairs).toEqual({ A: 1, B: 1, C: 0, D: 1, E: 1, F: 1 });
    expect(before.rules).toEqual({
      inclusive: { on: 4, out: 1, discuss: 0 },
      discuss: { on: 2, out: 1, discuss: 2 },
    });
    // Both stopped before the end of the set of all papers
    expect(before.unfinished.length).toBeGreaterThan(0);

    await service.saveReviewerDecision(
      studyId,
      { sourceId: ids[2], rater: "Consensus", decision: "EXCLUDE", note: "no plan at all" },
      null,
    );
    const after = await service.reviewerAgreement(studyId, "Rita", "Karl");
    expect(after.rules.discuss).toEqual({ on: 2, out: 2, discuss: 1 });
    expect(after.pairs.find((p) => p.sourceId === ids[2])).toMatchObject({
      letter: "E",
      consensus: "EXCLUDE",
      consensusNote: "no plan at all",
    });
  });

  it("applies the rule to the papers and logs why", async () => {
    const result = await service.applyReviewerDecisions(studyId, "Rita", "Karl", "discuss", null);
    expect(result).toEqual({ on: 2, out: 2, discuss: 1 });
    const papers = await prisma.source.findMany({
      where: { studyId },
      orderBy: { title: "asc" },
      select: { status: true, finalDecision: true, needsPdf: true, personDecisions: true },
    });
    expect(papers.map((p) => p.status)).toEqual([
      "NEEDS_REVIEW",
      "PENDING",
      "EXCLUDED",
      "EXCLUDED",
      "PENDING",
      "PENDING",
    ]);
    // Paper 4 is still to discuss: nothing changed, nothing logged
    expect(papers[4].personDecisions).toEqual([]);
    expect(papers[1]).toMatchObject({ finalDecision: null, needsPdf: true });
    expect(papers[2]).toMatchObject({ finalDecision: "EXCLUDE", needsPdf: false });
    expect(papers[2].personDecisions[0].note).toBe(
      "Rita and Karl: E (uncertain, exclude), agreed after discussion: exclude, no plan at all",
    );
    // The first reviewer's reason counts in the PRISMA diagram
    expect(papers[3].personDecisions[0].reason).toBe("I1");
  });
});

it.skipIf(url)("needs a database", () => {});
