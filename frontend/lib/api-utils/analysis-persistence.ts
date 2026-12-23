import type { AnalysisStage } from "@prisma/client";
import { prisma } from "@/lib/db";
import { analysisVerdict, type ScreeningOutcome } from "@/lib/screening-outcome";

/**
 * The criteria of a screening result as they are kept with the paper's analysis: without the
 * replies of the models. A reply is stored once, with its vote (`AnalysisVote.reply`); the
 * analysis is read for many papers at once, and its copy of the votes stays small.
 */
export function withoutReplies(criteria: any[] | null | undefined): any[] {
  return (criteria ?? []).map((criterion: any) => {
    const key = criterion?.votingDetails ? "votingDetails" : "voting_details";
    const details = criterion?.[key];
    if (!Array.isArray(details?.votes)) return criterion;
    return {
      ...criterion,
      [key]: {
        ...details,
        votes: details.votes.map((vote: any) => {
          const kept = { ...vote };
          delete kept.reply;
          return kept;
        }),
      },
    };
  });
}

/** A screening result as the browser gets it while a run goes on: without the replies. */
export function resultForBrowser<
  T extends { inclusion_criteria?: unknown[]; exclusion_criteria?: unknown[] },
>(result: T): T {
  return {
    ...result,
    inclusion_criteria: withoutReplies(result.inclusion_criteria),
    exclusion_criteria: withoutReplies(result.exclusion_criteria),
  };
}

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
    inclusionCriteria: withoutReplies(normalized.inclusionCriteria),
    exclusionCriteria: withoutReplies(normalized.exclusionCriteria),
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
 * abstract screening and of the full-text analysis do not touch each other. Each vote
 * keeps the reply of the model as it came, and the model version that wrote it.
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
            served: vote.served || null,
            decision: vote.error ? null : (vote.decision ?? null),
            confidence: vote.confidence,
            quote: vote.quote || null,
            quoteFound: vote.quoteFound ?? vote.quote_found ?? null,
            reasoning: vote.reasoning || null,
            error: vote.error || null,
            // As the model wrote it, also where no vote could be read from it
            reply: typeof vote.reply === "string" && vote.reply ? vote.reply : null,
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
