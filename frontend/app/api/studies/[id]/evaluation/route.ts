import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  evaluateScreening,
  excludingCriteria,
  type HumanDecision,
  type ToolVerdict,
} from "@/lib/evaluation";
import { toCsv } from "@/lib/services/export/csv";

/**
 * The title and abstract screening measured against one person's decisions: recall,
 * the share of their exclusions the tool passed on, precision, agreement and kappa,
 * and the papers the person kept that the tool excluded. With ?download=1, one CSV
 * row per paper.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const groups = await prisma.referenceDecision.groupBy({
      by: ["rater"],
      where: { studyId },
      _count: { _all: true },
      orderBy: { rater: "asc" },
    });
    const raters = groups.map((g) => ({ rater: g.rater, count: g._count._all }));
    if (raters.length === 0) {
      return NextResponse.json({ raters, rater: null, evaluation: null, misses: [] });
    }

    const asked = request.nextUrl.searchParams.get("rater");
    const rater = raters.some((r) => r.rater === asked) ? asked! : raters[0].rater;
    const decisions = await prisma.referenceDecision.findMany({
      where: { studyId, rater },
      select: {
        decision: true,
        source: {
          select: {
            id: true,
            title: true,
            doi: true,
            screeningVerdict: true,
            analysis: { select: { inclusionCriteria: true, exclusionCriteria: true } },
          },
        },
      },
      orderBy: { source: { title: "asc" } },
    });

    const tool = (d: (typeof decisions)[number]) =>
      (d.source.screeningVerdict as ToolVerdict | null) ?? null;
    const evaluation = evaluateScreening(
      decisions.map((d) => ({ human: d.decision as HumanDecision, tool: tool(d) })),
    );
    const isMiss = (d: (typeof decisions)[number]) =>
      d.decision === "INCLUDE" && tool(d) === "EXCLUDE";

    if (request.nextUrl.searchParams.get("download")) {
      const csv = toCsv(
        [
          "source_id",
          "title",
          "doi",
          "person",
          "person_decision",
          "tool_verdict",
          "passed_on",
          "agrees",
          "excluding_criteria",
        ],
        decisions.map((d) => {
          const verdict = tool(d);
          const passedOn = verdict === null ? null : verdict !== "EXCLUDE";
          return [
            d.source.id,
            d.source.title,
            d.source.doi,
            rater,
            d.decision,
            verdict ?? "NOT_SCREENED",
            passedOn === null ? null : passedOn ? "yes" : "no",
            passedOn === null ? null : passedOn === (d.decision === "INCLUDE") ? "yes" : "no",
            verdict === "EXCLUDE"
              ? excludingCriteria(d.source.analysis)
                  .map((c) => c.criterion)
                  .join(" | ")
              : null,
          ];
        }),
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="screening-vs-${rater.replace(/[^\w.-]+/g, "_")}.csv"`,
        },
      });
    }

    return NextResponse.json({
      raters,
      rater,
      evaluation,
      misses: decisions.filter(isMiss).map((d) => ({
        sourceId: d.source.id,
        title: d.source.title,
        doi: d.source.doi,
        criteria: excludingCriteria(d.source.analysis),
      })),
    });
  } catch (error) {
    console.error("Error evaluating the screening:", error);
    return NextResponse.json({ error: "Failed to evaluate the screening" }, { status: 500 });
  }
}
