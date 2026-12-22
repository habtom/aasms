import { NextRequest, NextResponse } from "next/server";
import { requestStop } from "@/lib/screening-runs";

/** Asks a full-text screening or a classification to stop after the papers in hand. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; runId: string }> },
) {
  const { id: studyId, runId } = await params;
  if (!requestStop(studyId, runId)) {
    return NextResponse.json({ error: "This run is not going on any more" }, { status: 404 });
  }
  return NextResponse.json({ stopping: true });
}
