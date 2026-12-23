import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { prisma } from "@/lib/db";
import { FIND_SELECT, findAndStorePdf } from "@/lib/services/pdfs/find";

/** Looks for a free copy of one paper, also when a search before found none. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const source = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: FIND_SELECT,
    });
    if (!source) return NextResponse.json({ error: "Source not found" }, { status: 404 });
    const outcome = await findAndStorePdf(source);
    return outcome.status === "failed"
      ? NextResponse.json({ error: outcome.message }, { status: 502 })
      : NextResponse.json(outcome);
  } catch (error) {
    return failure(error, "The search for the PDF failed");
  }
}
