import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { leftBehind, liveScreeningRuns } from "@/lib/screening-runs";
import { stabilityCandidates } from "@/lib/services/stability/stability-service";

/**
 * The state of the title and abstract screening of a study: the screenings running
 * now, the papers a stopped screening left behind, which can be screened now, and the
 * papers that can be screened again (screened, and not yet analyzed on their full text).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const waiting = await prisma.source.findMany({
      where: { studyId, status: "ANALYZING_INCLUSION" },
      select: { id: true, status: true, updatedAt: true, analysis: { select: { id: true } } },
    });
    const live = liveScreeningRuns(studyId, Date.now(), "screening");
    const screened = await stabilityCandidates(studyId);

    return NextResponse.json({
      leftBehindIds: leftBehind(
        waiting.map((p) => ({ ...p, screened: p.analysis !== null })),
        live,
      ),
      screenedIds: screened.map((paper) => paper.id),
      running: live.map((run) => ({
        total: run.total,
        done: run.done,
        startedAt: new Date(run.startedAt).toISOString(),
        lastEventAt: new Date(run.lastEventAt).toISOString(),
      })),
    });
  } catch (error) {
    console.error("Error loading the screening state:", error);
    return NextResponse.json({ error: "Failed to load the screening state" }, { status: 500 });
  }
}
