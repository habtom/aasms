import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { continueRound } from "@/lib/services/snowballing/rounds";

/** Looks up the papers of a round that were not reached, or failed. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; roundId: string }> },
) {
  try {
    const { id: studyId, roundId } = await params;
    const { papers } = await continueRound(studyId, roundId);
    return NextResponse.json({ papers }, { status: 202 });
  } catch (error) {
    return failure(error, "The look-up could not go on");
  }
}
