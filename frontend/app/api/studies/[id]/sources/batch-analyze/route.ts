import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import {
  commonImportBatch,
  countRunOutcome,
  currentSetup,
  finishRunRecord,
  startRunRecord,
  type RunOutcome,
} from "@/lib/services/screening/run-record";
import { STUDY_WITH_CRITERIA_AND_FACETS_INCLUDE } from "@/lib/queries/study-includes";
import { estimateForRecord } from "@/lib/services/screening/estimate";
import { addUsage, type ModelUsage } from "@/lib/services/screening/usage";
import {
  getChosenMetadata,
  buildSourceContent,
  buildClassificationSchema,
  downloadSourcePdf,
  callPythonService,
} from "@/lib/api-utils/source-preparation";
import {
  inclusionOutcome,
  normalizeInclusionResult,
  persistInclusionAnalysis,
  persistVotingData,
  updateSourceStatusAfterAnalysis,
} from "@/lib/api-utils/analysis-persistence";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;

    console.log("[batch-analyze] start", { studyId });

    const pendingSources = await prisma.source.findMany({
      where: { studyId, status: "PENDING" },
      include: {
        study: { include: STUDY_WITH_CRITERIA_AND_FACETS_INCLUDE },
        analysis: true,
      },
    });

    console.log("[batch-analyze] found sources", { studyId, count: pendingSources.length });

    // The full-text screening is one run: its set-up and criteria are those of the study
    const firstStudy = pendingSources[0]?.study;
    const record =
      pendingSources.length > 0
        ? await startRunRecord({
            studyId,
            stage: "FULL_TEXT",
            trigger: "full_text",
            paperCount: pendingSources.length,
            importBatchId: commonImportBatch(pendingSources),
            criteria: {
              researchQuestions: firstStudy?.researchQuestions?.map((rq) => rq.question) || [],
              inclusionCriteria:
                firstStudy?.parameters?.inclusionCriteria?.map((c) => c.criterion) || [],
              exclusionCriteria:
                firstStudy?.parameters?.exclusionCriteria?.map((c) => c.criterion) || [],
            },
            setup: await currentSetup(),
            startedBy: currentUser(request.headers)?.id ?? null,
            estimate: await estimateForRecord(
              studyId,
              "FULL_TEXT",
              pendingSources.map((s) => s.id),
            ),
          })
        : null;
    // Tokens per model so far, from the usage each paper's analysis reports
    let usage: ModelUsage[] = [];
    const count = (outcome: RunOutcome) =>
      record ? countRunOutcome(record.id, outcome, usage).catch(() => {}) : Promise.resolve();

    const stream = new ReadableStream({
      async start(controller) {
        let successCount = 0;
        let errorCount = 0;
        const includedCount = { value: 0 };
        const excludedCount = { value: 0 };
        const reviewCount = { value: 0 };
        const encoder = new TextEncoder();

        const sendEvent = (data: Record<string, any>) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        };

        try {
          for (let i = 0; i < pendingSources.length; i++) {
            const source = pendingSources[i];
            const current = i + 1;
            const total = pendingSources.length;

            try {
              console.log(`[batch-analyze] processing ${current}/${total}`, {
                sourceId: source.id,
                title: source.title,
              });

              const chosen = getChosenMetadata(source);
              const hasTextContent = !!chosen.content_excerpt;
              const hasAbstract = !!(chosen.abstract || source.abstract);

              if (!source.storagePath && !hasTextContent && !hasAbstract) {
                sendEvent({
                  type: "progress",
                  current,
                  total,
                  sourceId: source.id,
                  sourceTitle: source.title,
                  status: "skipped",
                  message: "No content available for analysis",
                });
                errorCount++;
                await count("failed");
                continue;
              }

              // Build payloads
              const sourceContent = buildSourceContent(source, chosen, {
                includePublicationDate: true,
              });
              const researchQuestions =
                source.study?.researchQuestions?.map((rq) => rq.question) || [];
              const inclusionCriteriaList =
                source.study?.parameters?.inclusionCriteria?.map((c) => c.criterion) || [];
              const exclusionCriteriaList =
                source.study?.parameters?.exclusionCriteria?.map((c) => c.criterion) || [];
              const classificationSchema = buildClassificationSchema(source.study?.facets || []);

              // Set status to analyzing
              await prisma.source.update({
                where: { id: source.id },
                data: { status: "ANALYZING_INCLUSION" },
              });

              // Download PDF if available
              const pdfBuffer = await downloadSourcePdf(source, {
                throwOnError: true,
                logPrefix: "[batch-analyze]",
              });

              // Call Python service
              const analyzePayload = {
                source_id: source.id,
                study_parameters: {
                  research_questions: researchQuestions,
                  inclusion_criteria: inclusionCriteriaList,
                  exclusion_criteria: exclusionCriteriaList,
                  classification_schema: classificationSchema,
                },
                source_content: sourceContent,
                previous_response_id: source.classificationThreadId,
              };

              const endpoint = pdfBuffer
                ? "/api/analyze-inclusion/file"
                : "/api/analyze-inclusion/text";
              const analyzeRes = await callPythonService(endpoint, analyzePayload, pdfBuffer);

              if (!analyzeRes.ok) {
                console.error("[batch-analyze] python-service failed", {
                  sourceId: source.id,
                  status: analyzeRes.status,
                });
                throw new Error(`Python service error: ${analyzeRes.status}`);
              }

              const analysisResult = await analyzeRes.json();
              usage = addUsage(usage, analysisResult.usage);

              // Normalize, persist, and update status
              const normalized = normalizeInclusionResult(analysisResult);
              const analysis = await persistInclusionAnalysis(
                source.id,
                sourceContent.content_excerpt,
                analysisResult,
                normalized,
              );

              if (normalized.votingEnabled) {
                await persistVotingData(
                  analysis.id,
                  normalized.inclusionCriteria,
                  normalized.exclusionCriteria,
                  "FULL_TEXT",
                  record?.id ?? null,
                );
              }

              const outcome = inclusionOutcome(analysisResult, normalized);
              const newStatus = await updateSourceStatusAfterAnalysis(
                source.id,
                outcome,
                normalized.contextResponseId,
              );

              if (outcome === "include") includedCount.value++;
              else if (outcome === "exclude") excludedCount.value++;
              else reviewCount.value++;
              await count(outcome);

              successCount++;
              console.log(`[batch-analyze] completed ${current}/${total}`, {
                sourceId: source.id,
                status: newStatus,
              });

              sendEvent({
                type: "progress",
                current,
                total,
                sourceId: source.id,
                sourceTitle: source.title,
                status: "success",
                message: "Analysis completed",
              });
            } catch (itemError) {
              errorCount++;
              await count("failed");
              console.error("[batch-analyze] error processing source", {
                sourceId: source.id,
                error: itemError instanceof Error ? itemError.message : String(itemError),
              });

              try {
                await prisma.source.update({
                  where: { id: source.id },
                  data: { status: "NEEDS_REVIEW" },
                });
              } catch (e) {
                console.error("[batch-analyze] failed to set NEEDS_REVIEW", e);
              }

              sendEvent({
                type: "progress",
                current: i + 1,
                total: pendingSources.length,
                sourceId: source.id,
                sourceTitle: source.title,
                status: "error",
                message: itemError instanceof Error ? itemError.message : "Unknown error",
              });
            }
          }

          sendEvent({
            type: "complete",
            summary: {
              total: pendingSources.length,
              success: successCount,
              errors: errorCount,
              included: includedCount.value,
              excluded: excludedCount.value,
              needsReview: reviewCount.value,
            },
          });

          controller.close();
        } catch (error) {
          console.error("[batch-analyze] stream error", error);
          controller.error(error);
        } finally {
          if (record) {
            await finishRunRecord(
              record.id,
              successCount + errorCount,
              pendingSources.length,
            ).catch((e) => console.error("[batch-analyze] could not close the run record", e));
          }
        }
      },
    });

    return new NextResponse(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("[batch-analyze] error", error);
    return NextResponse.json(
      {
        error: "Batch analysis failed",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
