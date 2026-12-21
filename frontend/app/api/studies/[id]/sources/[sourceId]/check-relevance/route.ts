import { NextRequest, NextResponse } from "next/server";
import { addUsage } from "@/lib/services/screening/usage";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import {
  saveScreeningVotes,
  screeningAnalysisFields,
  screeningSourceFields,
} from "@/lib/api-utils/screening-persistence";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";
import {
  countRunOutcome,
  currentSetup,
  finishRunRecord,
  startRunRecord,
} from "@/lib/services/screening/run-record";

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
        year: source.publicationDate ? source.publicationDate.getFullYear() : null,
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

    // 4. Update Source Result
    const outcome = screeningOutcome(result);
    const isRelevant = outcome === "include";

    // Needs PDF?
    const metaExt = (source.metadataExtension as any) || {};
    const hasPdfLink = !!metaExt.pdf_link;
    const finalNeedsPdf = isRelevant && !hasPdfLink && !source.hasPdf;

    const analysis = screeningAnalysisFields(result);

    const updated = await prisma.source.update({
      where: { id: sourceId },
      data: {
        ...screeningSourceFields(result),
        needsPdf: finalNeedsPdf,
        analysis: {
          upsert: {
            create: { extractedText: "", ...analysis },
            update: analysis,
          },
        },
      },
      select: { analysis: { select: { id: true } } },
    });
    if (updated.analysis) {
      await saveScreeningVotes(updated.analysis.id, result, record.id);
    }
    await countRunOutcome(record.id, outcome, addUsage([], result.usage));
    await finishRunRecord(record.id, 1, 1);

    // 5. Update Batch Stats. A paper to review counts as neither relevant nor irrelevant.
    if (source.importBatchId && outcome !== "review") {
      await prisma.importBatch.update({
        where: { id: source.importBatchId },
        data: {
          relevant: isRelevant ? { increment: 1 } : undefined,
          irrelevant: outcome === "exclude" ? { increment: 1 } : undefined,
          needsPdf: finalNeedsPdf ? { increment: 1 } : undefined,
        },
      });
    }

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
