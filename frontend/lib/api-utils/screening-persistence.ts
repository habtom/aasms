import { prisma } from "@/lib/db";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";

export type { ScreeningResult };

const REVIEW_NOTE =
  "Needs review: the screening reached no decision on at least one criterion " +
  "(a vote failed or the votes were tied).";

/**
 * The source fields a screening outcome sets. An excluded paper gets the tool's
 * EXCLUDE decision; a paper to review gets no decision, so it is never counted
 * as excluded.
 */
export function screeningSourceFields(result: ScreeningResult) {
  switch (screeningOutcome(result)) {
    case "include":
      return {
        status: "PENDING",
        finalDecision: null,
        decisionRationale: result.reasoning,
      } as const;
    case "exclude":
      return {
        status: "EXCLUDED",
        finalDecision: "EXCLUDE",
        decisionRationale: result.reasoning,
      } as const;
    case "review":
      return {
        status: "NEEDS_REVIEW",
        finalDecision: null,
        decisionRationale: `${REVIEW_NOTE} ${result.reasoning}`.trim(),
      } as const;
  }
}

/** The analysis record of a screening result. */
export function screeningAnalysisFields(result: ScreeningResult) {
  const outcome = screeningOutcome(result);
  return {
    inclusionRecommendation: outcome === "include",
    inclusionReasoning: result.reasoning,
    exclusionReasoning: outcome === "exclude" ? result.reasoning : "",
    confidenceScore: result.confidence,
    inclusionCriteria: result.inclusion_criteria || [],
    exclusionCriteria: result.exclusion_criteria || [],
  };
}

/**
 * Store the result of the title and abstract screening for one source and count it in
 * the source's import batch. A paper to review counts as neither relevant nor irrelevant.
 */
export async function saveScreeningResult(
  source: { id: string; importBatchId: string | null },
  result: ScreeningResult,
) {
  const outcome = screeningOutcome(result);
  const analysis = screeningAnalysisFields(result);

  await prisma.source.update({
    where: { id: source.id },
    data: {
      ...screeningSourceFields(result),
      needsPdf: outcome === "include",
      analysis: {
        upsert: {
          create: { extractedText: "", ...analysis },
          update: analysis,
        },
      },
    },
  });

  if (source.importBatchId && outcome !== "review") {
    await prisma.importBatch.update({
      where: { id: source.importBatchId },
      data:
        outcome === "include" ? { relevant: { increment: 1 } } : { irrelevant: { increment: 1 } },
    });
  }
}
