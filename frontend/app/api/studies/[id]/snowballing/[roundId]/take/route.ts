import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { takeCandidates } from "@/lib/services/snowballing/candidates";

/** Takes every open paper of a round into the study, to be screened like any other. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; roundId: string }> },
) {
  try {
    const { id: studyId, roundId } = await params;
    return NextResponse.json(await takeCandidates(studyId, roundId), { status: 201 });
  } catch (error) {
    return failure(error, "The papers could not be taken into the study");
  }
}
