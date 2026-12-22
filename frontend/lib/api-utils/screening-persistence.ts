import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { persistVotingData } from "@/lib/api-utils/analysis-persistence";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";
import { compactResult } from "@/lib/stability";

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

type Verdict = "INCLUDE" | "EXCLUDE" | "REVIEW";
const relevant = (verdict: Verdict | null | undefined) => Number(verdict === "INCLUDE");
const irrelevant = (verdict: Verdict | null | undefined) => Number(verdict === "EXCLUDE");

/**
 * Store the result of the title and abstract screening for one source, with the paper
 * and with its run, and count it in the source's import batch. A paper to review counts
 * as neither relevant nor irrelevant.
 *
 * Papers can be screened again, with other criteria. What a person decided on a paper
 * then stays: only the tool's own verdict and analysis are replaced.
 */
export async function saveScreeningResult(
  source: { id: string; importBatchId: string | null },
  result: ScreeningResult,
  runId: string | null = null,
  /** The paper's record links to its PDF, so none has to be found by hand */
  { hasPdfLink = false }: { hasPdfLink?: boolean } = {},
) {
  const outcome = screeningOutcome(result);
  const analysis = screeningAnalysisFields(result);
  const fields = screeningSourceFields(result);
  const verdict: Verdict = fields.screeningVerdict;

  const before = await prisma.source.findUnique({
    where: { id: source.id },
    select: {
      screeningVerdict: true,
      hasPdf: true,
      _count: { select: { personDecisions: true } },
    },
  });
  const decidedByPerson = (before?._count.personDecisions ?? 0) > 0;
  const needsPdf = outcome === "include" && !before?.hasPdf && !hasPdfLink;

  const updated = await prisma.source.update({
    where: { id: source.id },
    data: {
      ...(decidedByPerson ? { screeningVerdict: verdict } : { ...fields, needsPdf }),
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
  if (runId) {
    await saveRunResult(runId, source.id, verdict, result);
  }

  // Counted against the paper's earlier verdict, so that screening it again counts once
  const more = relevant(verdict) - relevant(before?.screeningVerdict);
  const less = irrelevant(verdict) - irrelevant(before?.screeningVerdict);
  if (source.importBatchId && (more !== 0 || less !== 0)) {
    await prisma.importBatch.update({
      where: { id: source.importBatchId },
      data: { relevant: { increment: more }, irrelevant: { increment: less } },
    });
  }
  return outcome;
}

/** The run's own verdict on a paper, kept when a later run screens the paper again. */
export async function saveRunResult(
  runId: string,
  sourceId: string,
  verdict: Verdict,
  result: ScreeningResult,
) {
  const compact = compactResult(result.inclusion_criteria ?? [], result.exclusion_criteria ?? []);
  const data = {
    verdict,
    result: compact
      ? (JSON.parse(JSON.stringify(compact)) as Prisma.InputJsonObject)
      : Prisma.DbNull,
  };
  await prisma.screeningRunResult.upsert({
    where: { runId_sourceId: { runId, sourceId } },
    create: { runId, sourceId, ...data },
    update: data,
  });
}
