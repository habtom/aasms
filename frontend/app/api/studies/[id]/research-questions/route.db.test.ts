// @vitest-environment node
/** Saving the research questions, on a real database (see TEST_DATABASE_URL). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PUT /api/studies/[id]/research-questions", () => {
  let prisma: (typeof import("@/lib/db"))["prisma"];
  let route: typeof import("./route");
  let studyId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import("@/lib/db"));
    route = await import("./route");
  });
  afterAll(async () => {
    if (!prisma) return;
    if (studyId) await prisma.study.deleteMany({ where: { id: studyId } });
    await prisma.$disconnect();
  });

  it("keeps a reworded question linked to its facet, and drops only what was removed", async () => {
    const study = await prisma.study.create({
      data: {
        title: "Questions",
        researchQuestions: {
          create: ["Which planners?", "Which agents?", "Which tests?"].map((question, order) => ({
            question,
            order,
          })),
        },
      },
      include: { researchQuestions: { orderBy: { order: "asc" } } },
    });
    studyId = study.id;
    const [planners, agents] = study.researchQuestions;
    await prisma.facet.create({
      data: {
        studyId,
        name: "Planner",
        type: "CLOSED",
        researchQuestions: { create: { researchQuestionId: planners.id } },
      },
    });

    const response = await route.PUT(
      new NextRequest("http://localhost:3000/x", {
        method: "PUT",
        body: JSON.stringify({
          researchQuestions: [
            { question: "Which agents?", order: 0 },
            { id: planners.id, question: "Which planners are combined?", order: 1 },
            { question: "How are they evaluated?", order: 2 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: studyId }) },
    );
    expect(response.status).toBe(200);

    const { data } = await response.json();
    expect(data.map((q: { question: string }) => q.question)).toEqual([
      "Which agents?",
      "Which planners are combined?",
      "How are they evaluated?",
    ]);
    expect([data[0].id, data[1].id]).toEqual([agents.id, planners.id]);
    const facet = await prisma.facet.findFirst({
      where: { studyId },
      include: { researchQuestions: true },
    });
    expect(facet?.researchQuestions.map((q) => q.researchQuestionId)).toEqual([planners.id]);
  });
});
