import { NextRequest, NextResponse } from "next/server";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { stoppedSearch } from "@/lib/services/pdfs/search";
import { stoppedRuns } from "@/lib/services/screening/run-record";

/**
 * What this server is working on for a study right now: screenings, classifications,
 * look-ups. And the last runs that a problem ended early, until the next one starts.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: studyId } = await params;
  return NextResponse.json({
    stopped: [...(await stoppedRuns(studyId)), ...stoppedSearch(studyId)],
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
