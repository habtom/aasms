import { NextRequest, NextResponse } from "next/server";
import { liveScreeningRuns } from "@/lib/screening-runs";

/** What this server is working on for a study right now: screenings, classifications, look-ups. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: studyId } = await params;
  return NextResponse.json({
    runs: liveScreeningRuns(studyId).map((run) => ({
      id: run.id,
      kind: run.kind,
      total: run.total,
      done: run.done,
      stopping: run.stopping,
      startedAt: new Date(run.startedAt).toISOString(),
    })),
  });
}
