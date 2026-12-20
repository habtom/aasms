import type { Prisma } from "@prisma/client";

/** A title and abstract screening result as the Python service reports it. */
export interface ScreeningResult {
  is_relevant: boolean;
  /**
   * True when the screening reached no decision on a criterion that settles the
   * outcome (a vote failed, or the votes were tied). is_relevant is false then, but
   * the paper must go to human review, not be excluded.
   */
  needs_review?: boolean;
  confidence: number;
  reasoning: string;
  inclusion_criteria?: Prisma.InputJsonValue[];
  exclusion_criteria?: Prisma.InputJsonValue[];
  /** Whether several models voted, and the summary of their votes. */
  voting_enabled?: boolean;
  voting_summary?: Prisma.InputJsonObject | null;
}

export type ScreeningOutcome = "include" | "exclude" | "review";

/** What the screening decided for a paper. Shared by the server and the browser. */
export function screeningOutcome(result: ScreeningResult): ScreeningOutcome {
  if (result.needs_review) return "review";
  return result.is_relevant ? "include" : "exclude";
}
