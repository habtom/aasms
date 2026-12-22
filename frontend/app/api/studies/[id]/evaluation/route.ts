import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { personPassesOn, toolPassesOn } from "@/lib/evaluation";
import { loadEvaluation } from "@/lib/services/screening/evaluation-service";
import { calibrationReport } from "@/lib/services/screening/calibration-report";
import { toCsv } from "@/lib/services/export/csv";

const fileName = (text: string) => text.replace(/[^\w.-]+/g, "_");

/**
 * The title and abstract screening measured against one person's decisions (?rater=):
 * recall, the share of their exclusions the tool passed on, precision, agreement and
 * kappa, the papers on which they differ with the cause a person noted, and the same
 * figures for every run on record. ?run= chooses a run instead of the current verdicts.
 *
 * With ?download=1, one CSV row per paper; with ?report=1, the whole comparison as a
 * Markdown text for the protocol.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const query = request.nextUrl.searchParams;
    const data = await loadEvaluation(studyId, {
      rater: query.get("rater"),
      run: query.get("run"),
    });

    if (query.get("report") && data.rater) {
      const report = await calibrationReport(studyId, data);
      return new NextResponse(report, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="screening-report-${fileName(data.rater)}.md"`,
        },
      });
    }

    if (query.get("download") && data.rater) {
      const decisions = await prisma.referenceDecision.findMany({
        where: { studyId, rater: data.rater },
        select: {
          decision: true,
          reason: true,
          note: true,
          source: { select: { id: true, title: true, doi: true, screeningVerdict: true } },
        },
        orderBy: { source: { title: "asc" } },
      });
      const ofRun = data.runId
        ? new Map(
            (
              await prisma.screeningRunResult.findMany({
                where: { runId: { in: data.runs.find((r) => r.id === data.runId)!.parts } },
                select: { sourceId: true, verdict: true },
              })
            ).map((r) => [r.sourceId, r.verdict]),
          )
        : null;
      const differences = new Map(data.differences.map((d) => [d.sourceId, d]));
      const csv = toCsv(
        [
          "source_id",
          "title",
          "doi",
          "person",
          "person_decision",
          "person_reason",
          "person_note",
          "tool_verdict",
          "passed_on",
          "agrees",
          "deciding_criteria",
          "difference_cause",
          "difference_note",
        ],
        decisions.map((d) => {
          const verdict = ofRun ? (ofRun.get(d.source.id) ?? null) : d.source.screeningVerdict;
          const passedOn = verdict === null ? null : toolPassesOn(verdict);
          const difference = differences.get(d.source.id);
          return [
            d.source.id,
            d.source.title,
            d.source.doi,
            data.rater,
            d.decision,
            d.reason,
            d.note,
            verdict ?? "NOT_SCREENED",
            passedOn === null ? null : passedOn ? "yes" : "no",
            passedOn === null ? null : passedOn === personPassesOn(d.decision) ? "yes" : "no",
            difference?.criteria.map((c) => `${c.label}: ${c.text}`).join(" | "),
            difference?.cause,
            difference?.causeNote,
          ];
        }),
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="screening-vs-${fileName(data.rater)}.csv"`,
        },
      });
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("Error evaluating the screening:", error);
    return NextResponse.json({ error: "Failed to evaluate the screening" }, { status: 500 });
  }
}
