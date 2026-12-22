import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { paperFacets } from "@/lib/services/classification/paper-facets";
import { runOptionsSchema, startClassification } from "@/lib/services/classification/run";

/**
 * Classifies one paper, again if it was before, and answers with its results. What a
 * person has set or confirmed on it stays.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const body = await request.json().catch(() => ({}));
    const parsed = runOptionsSchema.safeParse({
      ...body,
      papers: "kept",
      redo: "all",
      sourceIds: [sourceId],
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid options" }, { status: 400 });
    }
    const run = await startClassification(
      studyId,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    await run.done;
    const record = await prisma.screeningRun.findUnique({
      where: { id: run.runId },
      select: { failed: true },
    });
    if (record?.failed) {
      return NextResponse.json({ error: "The models gave no usable answer." }, { status: 502 });
    }
    return NextResponse.json(await paperFacets(studyId, sourceId));
  } catch (error) {
    return failure(error, "The paper could not be classified");
  }
}
