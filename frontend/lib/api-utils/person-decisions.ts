import type { Decision, SourceStatus } from "@prisma/client";

/**
 * A person's status change settles the paper's final decision: excluding it sets
 * EXCLUDE, including it lifts an earlier EXCLUDE, and moving it back into the screening
 * (Pending, Needs review and the like) clears the decision. The screening's own verdict
 * stays in `screeningVerdict` either way.
 */
export function finalDecisionAfterPersonSets(
  toStatus: SourceStatus,
  current: Decision | null,
): Decision | null {
  if (toStatus === "EXCLUDED") return "EXCLUDE";
  if (toStatus === "INCLUDED" || toStatus === "CLASSIFIED") {
    return current === "EXCLUDE" ? null : current;
  }
  return null;
}

/**
 * The update for a status that a person sets on a paper, and the log entry for it.
 * Returns null when the status does not change, so a metadata save logs nothing.
 */
export function personStatusChange(
  source: { status: SourceStatus; finalDecision: Decision | null },
  toStatus: SourceStatus,
  /** The person's ORCID iD, on a server with sign-in */
  decidedBy: string | null = null,
) {
  if (toStatus === source.status) return null;
  return {
    status: toStatus,
    finalDecision: finalDecisionAfterPersonSets(toStatus, source.finalDecision),
    personDecisions: {
      create: { fromStatus: source.status, toStatus, ...(decidedBy && { decidedBy }) },
    },
  };
}
