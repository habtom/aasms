import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { removeRound } from "@/lib/services/snowballing/rounds";

/** Takes back the last round, as long as none of its papers is in the screening. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; roundId: string }> },
) {
  try {
    const { id: studyId, roundId } = await params;
    await removeRound(studyId, roundId);
    return NextResponse.json({ removed: true });
  } catch (error) {
    return failure(error, "The round could not be taken back");
  }
}
