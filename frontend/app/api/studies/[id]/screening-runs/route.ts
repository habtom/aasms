import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { personLabel } from "@/lib/current-user";
import { failedVotesByRun } from "@/lib/services/screening/failed-votes";
import { fixInForce, runSetup } from "@/lib/fixed-setup";
import { fixesOf } from "@/lib/services/screening/fixed-setup";

/**
 * The record of every screening run of a study, newest first. A run still marked as
 * running that this server is no longer working on counts as stopped: the server was
 * restarted or the computer slept before it ended. With ?download=1 they come as a JSON
 * file, classifications included, for the protocol or a replication package. Where the
 * study has fixed a set-up, every screening of titles and abstracts says how it stands to
 * it (`setup`).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const [found, runs, fixes] = await Promise.all([
      prisma.study.findUnique({
        where: { id: studyId },
        select: {
          id: true,
          title: true,
          status: true,
          parameters: {
            select: {
              inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
              exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
            },
          },
        },
      }),
      prisma.screeningRun.findMany({
        where: { studyId },
        orderBy: { startedAt: "desc" },
        include: { importBatch: { select: { fileName: true, databaseSource: true } } },
      }),
      fixesOf(studyId),
    ]);
    if (!found) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }
    const { parameters, ...study } = found;

    // Whether the criteria have changed since the papers were last screened with them
    const latest = runs.find((run) => run.stage === "SCREENING" && run.trigger !== "stability");
    const sent = (latest?.criteria ?? null) as {
      inclusionCriteria?: string[];
      exclusionCriteria?: string[];
    } | null;
    const criteriaChanged =
      sent !== null &&
      JSON.stringify([sent.inclusionCriteria ?? [], sent.exclusionCriteria ?? []]) !==
        JSON.stringify([
          (parameters?.inclusionCriteria ?? []).map((c) => c.criterion),
          (parameters?.exclusionCriteria ?? []).map((c) => c.criterion),
        ]);

    const live = new Set(liveScreeningRuns(studyId).map((run) => run.id));
    const failedVotes = await failedVotesByRun(runs.map((run) => run.id));
    const records = runs.map((run) => ({
      ...run,
      failedVotes: failedVotes.get(run.id) ?? [],
      status: run.status === "RUNNING" && !live.has(run.id) ? "STOPPED" : run.status,
      startedByName: personLabel(run.startedBy),
      endRecorded: run.finishedAt !== null,
      // How it stands to the set-up the study has fixed, if it has
      setup: run.stage === "SCREENING" ? runSetup(fixes, run) : null,
    }));
    const inForce = fixInForce(fixes);
    const fixedSetup = inForce
      ? {
          id: inForce.id,
          runId: inForce.runId,
          fixedAt: inForce.createdAt.toISOString(),
          fixedByName: personLabel(inForce.fixedBy),
          note: inForce.note,
        }
      : null;

    if (request.nextUrl.searchParams.get("download")) {
      const file = JSON.stringify(
        { study, exportedAt: new Date().toISOString(), fixedSetup, runs: records },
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
    return NextResponse.json({
      study,
      runs: records.filter((run) => run.stage !== "CLASSIFICATION"),
      criteriaChanged,
      fixedSetup,
    });
  } catch (error) {
    console.error("Error loading the screening runs:", error);
    return NextResponse.json({ error: "Failed to load the screening runs" }, { status: 500 });
  }
}
