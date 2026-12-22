import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { leftBy, screeningsOf } from "@/lib/run-parts";
import { leftBehind, liveScreeningRuns } from "@/lib/screening-runs";
import { stabilityCandidates } from "@/lib/services/stability/stability-service";

/**
 * The state of the title and abstract screening of a study: the screenings running now, the
 * papers a stopped screening left behind, which can be screened now, and the papers that can
 * be screened again (screened, and not yet analyzed on their full text). When the last
 * screening went over these once more and stopped, `rest` holds those it did not reach.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const [waiting, screened, runs] = await Promise.all([
      prisma.source.findMany({
        where: { studyId, status: "ANALYZING_INCLUSION" },
        select: { id: true, status: true, updatedAt: true, analysis: { select: { id: true } } },
      }),
      stabilityCandidates(studyId),
      prisma.screeningRun.findMany({
        where: { studyId, stage: "SCREENING", trigger: { notIn: ["stability", "single"] } },
        orderBy: { startedAt: "asc" },
      }),
    ]);
    const live = liveScreeningRuns(studyId, Date.now(), "screening");
    const screenedIds = screened.map((paper) => paper.id);

    // The last screening, when it has ended before it reached every paper
    const parts = screeningsOf(runs).at(-1) ?? [];
    const last = parts.at(-1);
    const stopped = last && live.length === 0 && leftBy(last) > 0 ? last : null;
    let rest = null;
    if (stopped && parts[0].trigger === "again") {
      const reached = await prisma.screeningRunResult.findMany({
        where: { runId: { in: parts.map((run) => run.id) } },
        select: { sourceId: true },
      });
      const done = new Set(reached.map((r) => r.sourceId));
      const ids = screenedIds.filter((id) => !done.has(id));
      if (ids.length > 0) rest = { ids, total: screenedIds.length, problem: stopped.problem };
    }

    return NextResponse.json({
      leftBehindIds: leftBehind(
        waiting.map((p) => ({ ...p, screened: p.analysis !== null })),
        live,
        Date.now(),
        last?.finishedAt ? last.startedAt : undefined,
      ),
      // Why they were left behind, if a problem ended the screening
      problem: rest ? null : (stopped?.problem ?? null),
      screenedIds,
      rest,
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
