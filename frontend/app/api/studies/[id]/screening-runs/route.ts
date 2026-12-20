import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { personLabel } from "@/lib/current-user";

/**
 * The record of every screening run of a study, newest first. A run still marked as
 * running that this server is no longer working on counts as stopped: the server was
 * restarted or the computer slept before it ended. With ?download=1 the same list
 * comes as a JSON file, for the protocol or a replication package.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const [study, runs] = await Promise.all([
      prisma.study.findUnique({
        where: { id: studyId },
        select: { id: true, title: true, status: true },
      }),
      prisma.screeningRun.findMany({
        where: { studyId },
        orderBy: { startedAt: "desc" },
        include: { importBatch: { select: { fileName: true, databaseSource: true } } },
      }),
    ]);
    if (!study) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }

    const live = new Set(liveScreeningRuns(studyId).map((run) => run.id));
    const records = runs.map((run) => ({
      ...run,
      status: run.status === "RUNNING" && !live.has(run.id) ? "STOPPED" : run.status,
      startedByName: personLabel(run.startedBy),
      endRecorded: run.finishedAt !== null,
    }));

    if (request.nextUrl.searchParams.get("download")) {
      const file = JSON.stringify(
        { study, exportedAt: new Date().toISOString(), runs: records },
        null,
        2,
      );
      return new NextResponse(file, {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="screening-runs.json"`,
        },
      });
    }
    return NextResponse.json({ study, runs: records });
  } catch (error) {
    console.error("Error loading the screening runs:", error);
    return NextResponse.json({ error: "Failed to load the screening runs" }, { status: 500 });
  }
}
