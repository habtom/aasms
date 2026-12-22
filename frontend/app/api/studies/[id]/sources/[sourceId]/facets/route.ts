import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { paperFacets } from "@/lib/services/classification/paper-facets";

/** One paper with what was found on every facet, and the words it rests on. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const paper = await paperFacets(studyId, sourceId);
    if (!paper) return NextResponse.json({ error: "Paper not found" }, { status: 404 });
    return NextResponse.json(paper);
  } catch (error) {
    return failure(error, "The paper's classification could not be loaded");
  }
}
