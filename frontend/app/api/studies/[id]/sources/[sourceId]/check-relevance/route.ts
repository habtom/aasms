import { NextRequest, NextResponse } from "next/server";
import { addUsage } from "@/lib/services/screening/usage";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { saveScreeningResult, type ScreeningResult } from "@/lib/api-utils/screening-persistence";
import {
  countRunOutcome,
  currentSetup,
  finishRunRecord,
  startRunRecord,
} from "@/lib/services/screening/run-record";
import { publicationYear } from "@/lib/publication-year";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;

    // 1. Fetch Source & Study Parameters
    const source = await prisma.source.findUnique({
      where: { id: sourceId },
      include: {
        study: {
          include: {
            parameters: {
              include: {
                inclusionCriteria: { orderBy: { order: "asc" } },
                exclusionCriteria: { orderBy: { order: "asc" } },
              },
            },
            researchQuestions: { orderBy: { order: "asc" } },
          },
        },
      },
    });

    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    // 2. Prepare Payload for Python
    const payload = {
      source: {
        title: source.title,
        authors: source.authors,
        year: publicationYear(source.publicationDate),
        venue: source.venue,
        doi: source.doi,
        abstract: source.abstract,
        url: source.originalUrl,
        // Optional extras
        bibtex: source.bibtex,
      },
      research_questions: source.study.researchQuestions.map((rq) => rq.question),
      inclusion_criteria:
        source.study.parameters?.inclusionCriteria.map((ic) => ic.criterion) || [],
      exclusion_criteria:
        source.study.parameters?.exclusionCriteria.map((ic) => ic.criterion) || [],
    };

    // 3. Call Python analysis, noting the set-up it runs with
    const setup = await currentSetup();
    const response = await fetch(`${PYTHON_SERVICE_URL}/api/import/check-relevance`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const txt = await response.text();
      // If fail, update source to error state? or just return error
      // Let's mark import batch as having error?
      if (source.importBatchId) {
        await prisma.importBatch.update({
          where: { id: source.importBatchId },
          data: { errors: { increment: 1 } },
        });
      }
      throw new Error(`Python analysis failed: ${txt}`);
    }

    const result: ScreeningResult = await response.json();
    const record = await startRunRecord({
      studyId,
      stage: "SCREENING",
      trigger: "single",
      paperCount: 1,
      importBatchId: source.importBatchId,
      criteria: {
        researchQuestions: payload.research_questions,
        inclusionCriteria: payload.inclusion_criteria,
        exclusionCriteria: payload.exclusion_criteria,
      },
      setup,
      startedBy: currentUser(request.headers)?.id ?? null,
    });

    // 4. Store the result with the paper and its run
    const metaExt = (source.metadataExtension as { pdf_link?: string } | null) ?? {};
    const outcome = await saveScreeningResult(source, result, record.id, {
      hasPdfLink: Boolean(metaExt.pdf_link),
    });
    await countRunOutcome(record.id, outcome, addUsage([], result.usage));
    await finishRunRecord(record.id, 1, 1);
    const isRelevant = outcome === "include";

    return NextResponse.json({ success: true, isRelevant, needsReview: outcome === "review" });
  } catch (error) {
    console.error("Check Relevance Error:", error);
    return NextResponse.json(
      {
        error: "Failed to check relevance",
        details: error instanceof Error ? error.message : "Unknown",
      },
      { status: 500 },
    );
  }
}
