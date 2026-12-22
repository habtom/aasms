import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { frequency, loadStudyMap } from "@/lib/services/analysis";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import type { RQSummaryData, RQSummaryItem } from "@/types/analysis";

const GENERATION_FAILED = "Generating summaries failed. Nothing was changed.";

// True if research questions were added, removed, reworded or reordered since generating
function questionsChanged(summaries: RQSummaryItem[], questions: { question: string }[]) {
  return (
    summaries.length !== questions.length ||
    summaries.some((s, i) => s.question.trim() !== questions[i].question.trim())
  );
}

// Returns the last saved summaries exactly as generated, or null if none were saved.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;

    const study = await prisma.study.findUnique({
      where: { id: studyId },
      select: {
        rqSummaries: true,
        rqSummariesGeneratedAt: true,
        researchQuestions: { select: { question: true }, orderBy: { order: "asc" } },
      },
    });

    if (!study) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }

    const summaries = (study.rqSummaries as { summaries?: RQSummaryItem[] } | null)?.summaries;

    if (!summaries?.length) {
      return NextResponse.json({ data: null });
    }

    const data: RQSummaryData = {
      summaries,
      generatedAt: study.rqSummariesGeneratedAt?.toISOString() ?? null,
      questionsChanged: questionsChanged(summaries, study.researchQuestions),
    };
    return NextResponse.json({ data });
  } catch (error) {
    console.error("Error fetching RQ summaries:", error);
    return NextResponse.json({ error: "Failed to fetch RQ summaries" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;

    // Fetch study with RQs and facets
    const study = await prisma.study.findUnique({
      where: { id: studyId },
      include: {
        researchQuestions: { orderBy: { order: "asc" } },
        facets: {
          include: {
            categories: { orderBy: { order: "asc" } },
            researchQuestions: true,
          },
          orderBy: { order: "asc" },
        },
      },
    });

    if (!study) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }

    if (study.researchQuestions.length === 0) {
      return NextResponse.json(
        { error: "Add research questions before generating summaries." },
        { status: 400 },
      );
    }

    // How the included papers spread over each facet's categories
    const map = await loadStudyMap(studyId);
    const facetData = study.facets.map((facet) => ({
      id: facet.id,
      name: facet.name,
      type: facet.type,
      research_question_ids: facet.researchQuestions.map((frq) => frq.researchQuestionId),
      categories: frequency(map, { type: "facet", facetId: facet.id }).items.map((item) => ({
        name: item.label,
        count: item.count,
        percentage: item.percentage,
      })),
    }));

    // Fetch included sources with classifications for evidence
    const sources = await prisma.source.findMany({
      where: { studyId, ...INCLUDED_WHERE, status: "CLASSIFIED" },
      include: {
        analysis: {
          include: {
            classifications: {
              include: {
                facet: true,
                category: true,
              },
            },
          },
        },
      },
      take: 20,
      orderBy: { updatedAt: "desc" },
    });

    const sourceEvidence = sources.map((source) => {
      const classifications: Record<string, string> = {};
      if (source.analysis) {
        for (const c of source.analysis.classifications) {
          const word = c.category?.name ?? c.value;
          if (!word) continue;
          const before = classifications[c.facet.name];
          classifications[c.facet.name] = before ? `${before}; ${word}` : word;
        }
      }
      return {
        title: source.title,
        abstract: source.abstract || "",
        classifications,
      };
    });

    // Call Python service
    const researchQuestions = study.researchQuestions.map((rq) => ({
      id: rq.id,
      question: rq.question,
    }));

    const pythonRes = await fetch(`${PYTHON_SERVICE_URL}/api/rq-summaries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        research_questions: researchQuestions,
        facet_data: facetData,
        source_evidence: sourceEvidence,
      }),
    });

    if (!pythonRes.ok) {
      const errorText = await pythonRes.text();
      console.error("Python service rq-summaries error:", errorText);
      return NextResponse.json({ error: GENERATION_FAILED }, { status: pythonRes.status });
    }

    const result: { summaries?: RQSummaryItem[] } = await pythonRes.json();
    const summaries = result.summaries ?? [];
    const failedCount = summaries.filter((s) => s.failed).length;

    // Only complete runs are saved, so a failure never replaces a saved summary
    if (failedCount > 0 || summaries.length !== study.researchQuestions.length) {
      console.error(
        `rq-summaries: ${failedCount} failed, ${summaries.length} returned for ${study.researchQuestions.length} RQs`,
      );
      const error =
        failedCount > 0
          ? `Generating failed for ${failedCount} of ${summaries.length} research questions. Nothing was changed.`
          : GENERATION_FAILED;
      return NextResponse.json({ error }, { status: 502 });
    }

    const now = new Date();
    let saveFailed = false;
    try {
      await prisma.study.update({
        where: { id: studyId },
        data: { rqSummaries: { summaries }, rqSummariesGeneratedAt: now },
      });
    } catch (error) {
      // Still show the summaries; the LLM calls already ran
      console.error("Error saving RQ summaries:", error);
      saveFailed = true;
    }

    const data: RQSummaryData = {
      summaries,
      generatedAt: now.toISOString(),
      questionsChanged: false,
      saveFailed,
    };
    return NextResponse.json({ data });
  } catch (error) {
    console.error("Error generating RQ summaries:", error);
    return NextResponse.json({ error: GENERATION_FAILED }, { status: 500 });
  }
}
