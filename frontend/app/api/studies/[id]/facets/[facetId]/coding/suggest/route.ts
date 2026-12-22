import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { codingState, suggestPlaces } from "@/lib/services/classification/coding";

/** Asks a model where the open concepts could go; its suggestions wait for a person. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; facetId: string }> },
) {
  try {
    const { id: studyId, facetId } = await params;
    await suggestPlaces(studyId, facetId, currentUser(request.headers)?.id ?? null);
    return NextResponse.json(await codingState(studyId, facetId));
  } catch (error) {
    return failure(error, "No suggestions could be made");
  }
}
