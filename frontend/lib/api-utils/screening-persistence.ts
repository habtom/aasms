import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { persistVotingData } from "@/lib/api-utils/analysis-persistence";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";

export type { ScreeningResult };

const REVIEW_NOTE =
  "Needs review: the screening reached no decision on at least one criterion " +
  "(the models found it unclear, had no majority, or failed).";

/**
 * The source fields a screening outcome sets. The screening's verdict goes into
 * `screeningVerdict` and the status, never into `finalDecision`: that field is settled
 * later, by a person or by the full-text steps, so a person can overturn the
 * screening by changing the status. A paper to review is never counted as excluded.
 */
export function screeningSourceFields(result: ScreeningResult) {
  switch (screeningOutcome(result)) {
    case "include":
      return {
        status: "PENDING",
        screeningVerdict: "INCLUDE",
        finalDecision: null,
        decisionRationale: result.reasoning,
      } as const;
    case "exclude":
      return {
        status: "EXCLUDED",
        screeningVerdict: "EXCLUDE",
        finalDecision: null,
        decisionRationale: result.reasoning,
      } as const;
    case "review":
      return {
        status: "NEEDS_REVIEW",
        screeningVerdict: "REVIEW",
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
    votingEnabled: result.voting_enabled ?? false,
    votingSummary: result.voting_summary ?? Prisma.DbNull,
  };
}

/**
 * Keep every model's vote of the screening as its own row, apart from the votes of a
 * later full-text analysis, which rewrites the analysis record.
 */
export async function saveScreeningVotes(
  analysisId: string,
  result: ScreeningResult,
  runId: string | null = null,
) {
  await persistVotingData(
    analysisId,
    result.inclusion_criteria || [],
    result.exclusion_criteria || [],
    "SCREENING",
    runId,
  );
}

/**
 * Store the result of the title and abstract screening for one source and count it in
 * the source's import batch. A paper to review counts as neither relevant nor irrelevant.
 */
export async function saveScreeningResult(
  source: { id: string; importBatchId: string | null },
  result: ScreeningResult,
  runId: string | null = null,
) {
  const outcome = screeningOutcome(result);
  const analysis = screeningAnalysisFields(result);

  const updated = await prisma.source.update({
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
    select: { analysis: { select: { id: true } } },
  });

  if (updated.analysis) {
    await saveScreeningVotes(updated.analysis.id, result, runId);
  }

  if (source.importBatchId && outcome !== "review") {
    await prisma.importBatch.update({
      where: { id: source.importBatchId },
      data:
        outcome === "include" ? { relevant: { increment: 1 } } : { irrelevant: { increment: 1 } },
    });
  }
  return outcome;
}
