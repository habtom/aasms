import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { screenTitleAndAbstract } from "@/lib/services/screening/screen-one";

/** Screens the title and abstract of one paper. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  const { id: studyId, sourceId } = await params;
  const source = await prisma.source.findFirst({ where: { id: sourceId, studyId } });
  if (!source) return NextResponse.json({ error: "Source not found" }, { status: 404 });
  try {
    const outcome = await screenTitleAndAbstract(source, currentUser(request.headers)?.id ?? null);
    return NextResponse.json({
      success: true,
      isRelevant: outcome === "include",
      needsReview: outcome === "review",
    });
  } catch (error) {
    if (source.importBatchId) {
      await prisma.importBatch
        .update({ where: { id: source.importBatchId }, data: { errors: { increment: 1 } } })
        .catch(() => {});
    }
    return failure(error, "The paper could not be screened");
  }
}
