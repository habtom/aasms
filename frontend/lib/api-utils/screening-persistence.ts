import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/** A title and abstract screening result as the Python service reports it. */
export interface ScreeningResult {
  is_relevant: boolean;
  confidence: number;
  reasoning: string;
  inclusion_criteria?: Prisma.InputJsonValue[];
  exclusion_criteria?: Prisma.InputJsonValue[];
}

/**
 * Store the result of the title and abstract screening for one source and count it in
 * the source's import batch.
 */
export async function saveScreeningResult(
  source: { id: string; importBatchId: string | null },
  result: ScreeningResult,
) {
  const isRelevant = result.is_relevant;

  await prisma.source.update({
    where: { id: source.id },
    data: {
      status: isRelevant ? "PENDING" : "EXCLUDED",
      needsPdf: isRelevant,
      finalDecision: isRelevant ? null : "EXCLUDE",
      decisionRationale: result.reasoning,
      analysis: {
        upsert: {
          create: {
            extractedText: "",
            inclusionRecommendation: isRelevant,
            inclusionReasoning: result.reasoning,
            exclusionReasoning: isRelevant ? "" : result.reasoning,
            confidenceScore: result.confidence,
            inclusionCriteria: result.inclusion_criteria || [],
            exclusionCriteria: result.exclusion_criteria || [],
          },
          update: {
            inclusionRecommendation: isRelevant,
            inclusionReasoning: result.reasoning,
            exclusionReasoning: isRelevant ? "" : result.reasoning,
            confidenceScore: result.confidence,
            inclusionCriteria: result.inclusion_criteria || [],
            exclusionCriteria: result.exclusion_criteria || [],
          },
        },
      },
    },
  });

  if (source.importBatchId) {
    await prisma.importBatch.update({
      where: { id: source.importBatchId },
      data: {
        relevant: isRelevant ? { increment: 1 } : undefined,
        irrelevant: !isRelevant ? { increment: 1 } : undefined,
      },
    });
  }
}
