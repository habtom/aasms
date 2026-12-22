import type { Prisma } from "@prisma/client";

/** A title and abstract screening result as the Python service reports it. */
export interface ScreeningResult {
  is_relevant: boolean;
  /**
   * True when the screening reached no decision on a criterion that settles the
   * outcome (the models found it unclear, had no majority, or failed). is_relevant is
   * false then, but the paper must go to human review, not be excluded.
   */
  needs_review?: boolean;
  confidence: number;
  reasoning: string;
  inclusion_criteria?: Prisma.InputJsonValue[];
  exclusion_criteria?: Prisma.InputJsonValue[];
  /** Whether several models voted, and the summary of their votes. */
  voting_enabled?: boolean;
  voting_summary?: Prisma.InputJsonObject | null;
  /** Calls and tokens per model this paper used (see lib/services/screening/usage.ts) */
  usage?: unknown;
}

export type ScreeningOutcome = "include" | "exclude" | "review";

/** What the screening decided for a paper. Shared by the server and the browser. */
export function screeningOutcome(result: ScreeningResult): ScreeningOutcome {
  if (result.needs_review) return "review";
  return result.is_relevant ? "include" : "exclude";
}

/** One criterion result as stored with a paper's analysis. */
export interface CriterionOutcome {
  decision?: boolean;
  fulfilled?: boolean;
  /** True when the votes settled nothing: unclear, no majority, or too few valid votes. */
  undecided?: boolean;
}

/**
 * The tool's verdict on a paper, read from its stored analysis. A negative
 * recommendation is "review" when no decided criterion rules the paper out and at
 * least one criterion is undecided (the rule of decide_recommendation in the Python
 * service). Analyses stored before criteria carried "undecided" read as before.
 */
export function analysisVerdict(
  inclusionRecommendation: boolean,
  inclusionCriteria: CriterionOutcome[],
  exclusionCriteria: CriterionOutcome[],
): ScreeningOutcome {
  if (inclusionRecommendation) return "include";
  const met = (c: CriterionOutcome) => Boolean(c.decision ?? c.fulfilled);
  const ruledOut =
    inclusionCriteria.some((c) => !c.undecided && !met(c)) ||
    exclusionCriteria.some((c) => !c.undecided && met(c));
  const anyUndecided = [...inclusionCriteria, ...exclusionCriteria].some((c) => c.undecided);
  return !ruledOut && anyUndecided ? "review" : "exclude";
}

/**
 * The agreement badge of one criterion, or null with fewer than two valid votes.
 * "Unanimous" only when every model voted and all agree, as in the vote summary.
 */
export function criterionAgreementLabel(
  votes: { error?: string | null }[],
  voteCount: number,
  agreementRatio: number,
): string | null {
  const failed = votes.filter((vote) => vote.error).length;
  if (votes.length - failed < 2) return null;
  if (agreementRatio === 1 && failed === 0) return "Unanimous";
  const label = `${voteCount}/${votes.length}`;
  return failed > 0 ? `${label}, ${failed} failed` : label;
}
