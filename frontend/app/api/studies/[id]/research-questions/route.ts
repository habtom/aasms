import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { z } from "zod";

const researchQuestionsSchema = z.object({
  researchQuestions: z.array(
    z.object({
      id: z.string().optional(),
      question: z.string().min(1, "Question is required"),
      order: z.number().int().min(0),
    }),
  ),
});

/**
 * Makes the study's research questions those of the list. A question that is only reworded
 * or moved stays the same one, so that the facets that answer it stay linked to it.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const body = await request.json();
    const validation = researchQuestionsSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validation.error.errors },
        { status: 400 },
      );
    }

    // Check if study exists
    const study = await prisma.study.findUnique({
      where: { id: studyId },
    });

    if (!study) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }

    await prisma.$transaction(async (tx) => {
      const before = await tx.researchQuestion.findMany({
        where: { studyId },
        select: { id: true, question: true },
      });
      const taken = new Set<string>();
      const same = (rq: { id?: string; question: string }) => {
        const found = rq.id
          ? before.find((b) => b.id === rq.id)
          : before.find((b) => b.question === rq.question && !taken.has(b.id));
        if (found) taken.add(found.id);
        return found?.id;
      };
      const wanted = validation.data.researchQuestions.map((rq) => ({ ...rq, id: same(rq) }));
      await tx.researchQuestion.deleteMany({ where: { studyId, id: { notIn: [...taken] } } });
      for (const { id, question, order } of wanted) {
        if (id) await tx.researchQuestion.update({ where: { id }, data: { question, order } });
        else await tx.researchQuestion.create({ data: { studyId, question, order } });
      }
    });

    // Fetch the newly created questions to return them
    const updatedQuestions = await prisma.researchQuestion.findMany({
      where: { studyId },
      orderBy: { order: "asc" },
    });

    return NextResponse.json({ data: updatedQuestions });
  } catch (error) {
    console.error("Error updating research questions:", error);
    return NextResponse.json({ error: "Failed to update research questions" }, { status: 500 });
  }
}
