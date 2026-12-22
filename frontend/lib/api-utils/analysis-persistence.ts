import type { AnalysisStage } from "@prisma/client";
import { prisma } from "@/lib/db";
import { analysisVerdict, type ScreeningOutcome } from "@/lib/screening-outcome";

/**
 * Normalize a single criterion from the Python service response,
 * handling both camelCase and snake_case field names.
 */
function normalizeCriterion(c: any) {
  return {
    criterion: c.criterion,
    fulfilled: c.decision ?? c.fulfilled ?? false,
    reasoning: c.reasoning || "",
    confidence: c.confidence ?? 0.5,
    // The votes settled nothing on this criterion (unclear, no majority, or failed)
    undecided: Boolean(c.undecided),
    // With one model, the words its answer rests on; with several, each vote has its own
    ...(c.quote ? { quote: c.quote, quoteFound: c.quoteFound ?? c.quote_found ?? null } : {}),
    // Preserve voting details if present
    ...(c.votingDetails || c.voting_details
      ? { votingDetails: c.votingDetails || c.voting_details }
      : {}),
  };
}

/**
 * Normalize inclusion analysis results from the Python service response.
 * Handles both camelCase and snake_case field names.
 */
export function normalizeInclusionResult(analysisResult: any) {
  const inclusionCriteria = (
    analysisResult.inclusionCriteria ||
    analysisResult.inclusion_criteria ||
    []
  ).map(normalizeCriterion);

  const exclusionCriteria = (
    analysisResult.exclusionCriteria ||
    analysisResult.exclusion_criteria ||
    []
  ).map(normalizeCriterion);

  return {
    inclusionCriteria,
    exclusionCriteria,
    inclusionReasoning:
      analysisResult.inclusionReasoning || analysisResult.inclusion_reasoning || "",
    exclusionReasoning:
      analysisResult.exclusionReasoning || analysisResult.exclusion_reasoning || "",
    relevanceScore: analysisResult.relevanceScore ?? analysisResult.relevance_score ?? null,
    qualityNotes: analysisResult.qualityNotes || analysisResult.quality_notes || null,
    votingEnabled: analysisResult.votingEnabled || analysisResult.voting_enabled || false,
    needsReview: Boolean(analysisResult.needsReview ?? analysisResult.needs_review),
    votingSummary: analysisResult.votingSummary || analysisResult.voting_summary || null,
    contextResponseId:
      analysisResult.contextResponseId || analysisResult.context_response_id || null,
  };
}

/**
 * Persist inclusion analysis results to the database via upsert.
 */
export async function persistInclusionAnalysis(
  sourceId: string,
  contentExcerpt: string,
  analysisResult: any,
  normalized: ReturnType<typeof normalizeInclusionResult>,
) {
  const analysisData = {
    extractedText: contentExcerpt || "",
    inclusionRecommendation: analysisResult.recommendation === "include",
    inclusionReasoning: normalized.inclusionReasoning,
    exclusionReasoning: normalized.exclusionReasoning,
    confidenceScore: parseFloat(analysisResult.confidence || 0),
    relevanceScore: normalized.relevanceScore,
    qualityNotes: normalized.qualityNotes,
    inclusionCriteria: normalized.inclusionCriteria,
    exclusionCriteria: normalized.exclusionCriteria,
    votingEnabled: normalized.votingEnabled,
    votingSummary: normalized.votingSummary,
  };

  return prisma.sourceAnalysis.upsert({
    where: { sourceId },
    update: analysisData,
    create: { sourceId, ...analysisData },
  });
}

/**
 * Extract and persist individual voting data from inclusion/exclusion criteria.
 *
 * Votes are kept per stage and never deleted: when a stage is run again, its earlier
 * votes are marked as superseded and the new ones count. The votes of the title and
 * abstract screening and of the full-text analysis do not touch each other.
 */
export async function persistVotingData(
  analysisId: string,
  inclusionCriteria: any[],
  exclusionCriteria: any[],
  stage: AnalysisStage = "FULL_TEXT",
  runId: string | null = null,
) {
  await prisma.analysisVote.updateMany({
    where: { analysisId, stage, superseded: false },
    data: { superseded: true },
  });

  const votesToCreate: any[] = [];

  const extractVotes = (criteria: any[], criterionType: string) => {
    criteria.forEach((criterion: any, index: number) => {
      const votingDetails = criterion.votingDetails || criterion.voting_details;
      if (votingDetails?.votes) {
        votingDetails.votes.forEach((vote: any) => {
          votesToCreate.push({
            analysisId,
            criterionType,
            criterionIndex: index,
            criterionText: criterion.criterion,
            provider: vote.provider,
            model: vote.model || null,
            decision: vote.error ? null : (vote.decision ?? null),
            confidence: vote.confidence,
            quote: vote.quote || null,
            quoteFound: vote.quoteFound ?? vote.quote_found ?? null,
            reasoning: vote.reasoning || null,
            error: vote.error || null,
            stage,
            runId,
          });
        });
      }
    });
  };

  extractVotes(inclusionCriteria, "INCLUSION");
  extractVotes(exclusionCriteria, "EXCLUSION");

  if (votesToCreate.length > 0) {
    await prisma.analysisVote.createMany({ data: votesToCreate });
    console.log("[voting] data persisted", {
      analysisId,
      stage,
      votesCount: votesToCreate.length,
      providers: [...new Set(votesToCreate.map((v) => v.provider))],
    });
  }
}

/**
 * What a full-text inclusion analysis decided. An undecided criterion that settles the
 * outcome (unclear, without a majority, or failed) leaves the paper to a person: the service
 * says so with needs_review, and older replies are read from their criteria.
 */
export function inclusionOutcome(
  analysisResult: { recommendation?: string },
  normalized: Pick<
    ReturnType<typeof normalizeInclusionResult>,
    "needsReview" | "inclusionCriteria" | "exclusionCriteria"
  >,
): ScreeningOutcome {
  if (analysisResult.recommendation === "include") return "include";
  if (normalized.needsReview) return "review";
  return analysisVerdict(false, normalized.inclusionCriteria, normalized.exclusionCriteria);
}

const STATUS_AFTER: Record<
  ScreeningOutcome,
  "ANALYZING_CLASSIFICATION" | "EXCLUDED" | "NEEDS_REVIEW"
> = {
  include: "ANALYZING_CLASSIFICATION",
  exclude: "EXCLUDED",
  review: "NEEDS_REVIEW",
};

/**
 * Update source status after inclusion analysis: included papers go on to the
 * classification, excluded ones out, and those the votes left open to Needs review.
 */
export async function updateSourceStatusAfterAnalysis(
  sourceId: string,
  outcome: ScreeningOutcome,
  contextResponseId: string | null,
) {
  const newStatus = STATUS_AFTER[outcome];
  await prisma.source.update({
    where: { id: sourceId },
    data: {
      status: newStatus,
      ...(contextResponseId ? { classificationThreadId: contextResponseId } : {}),
    },
  });
  console.log(`[analysis] status -> ${newStatus}`, { sourceId });
  return newStatus;
}
