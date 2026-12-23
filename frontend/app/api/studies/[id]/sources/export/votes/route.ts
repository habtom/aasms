import { NextRequest, NextResponse } from "next/server";
import type { AnalysisStage } from "@prisma/client";
import { prisma } from "@/lib/db";
import { votesCsv } from "@/lib/services/export/votes-csv";

const STAGES: AnalysisStage[] = ["SCREENING", "FULL_TEXT"];

/**
 * GET /api/studies/[id]/sources/export/votes?stage=SCREENING|FULL_TEXT|all&runs=all
 *
 * Every model's vote on every criterion of every paper, as CSV (one row per vote). Of
 * papers screened more than once, the votes of the latest run; with runs=all, those of
 * every run (told apart by run_id and superseded).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const query = new URL(request.url).searchParams;
    const stage = query.get("stage") || "all";
    const allRuns = query.get("runs") === "all";

    if (stage !== "all" && !STAGES.includes(stage as AnalysisStage)) {
      return NextResponse.json(
        { error: 'stage must be "SCREENING", "FULL_TEXT" or "all"' },
        { status: 400 },
      );
    }

    const study = await prisma.study.findUnique({
      where: { id: studyId },
      select: { id: true, title: true },
    });
    if (!study) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }

    const papers = await prisma.source.findMany({
      where: { studyId },
      orderBy: { uploadedAt: "asc" },
      select: {
        id: true,
        title: true,
        doi: true,
        publicationDate: true,
        status: true,
        finalDecision: true,
        screeningVerdict: true,
        personDecisions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { toStatus: true, createdAt: true, decidedBy: true },
        },
        auditDraw: { select: { kind: true } },
        auditDecision: true,
        auditDecidedAt: true,
        auditDecidedBy: true,
        auditNote: true,
        importBatch: { select: { fileName: true } },
        analysis: {
          select: {
            votes: {
              where: {
                ...(stage === "all" ? {} : { stage: stage as AnalysisStage }),
                ...(allRuns ? {} : { superseded: false }),
              },
              orderBy: [
                { stage: "asc" },
                { superseded: "asc" },
                { criterionType: "asc" },
                { criterionIndex: "asc" },
                { provider: "asc" },
              ],
              select: {
                stage: true,
                criterionType: true,
                criterionIndex: true,
                criterionText: true,
                provider: true,
                model: true,
                decision: true,
                confidence: true,
                quote: true,
                quoteFound: true,
                reasoning: true,
                error: true,
                createdAt: true,
                runId: true,
                superseded: true,
                served: true,
                reply: true,
              },
            },
          },
        },
      },
    });

    const slug = study.title
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-|-$/g, "")
      .toLowerCase();
    const date = new Date().toISOString().slice(0, 10);
    const filename = `${slug.slice(0, 40) || "study"}-votes-${stage.toLowerCase()}-${date}.csv`;

    return new NextResponse(votesCsv(papers), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Votes export error:", error);
    return NextResponse.json({ error: "Failed to export the votes" }, { status: 500 });
  }
}
