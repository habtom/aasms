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
  /** The criterion the person names for it, and a note */
  why: { reason?: string | null; note?: string | null } = {},
) {
  if (toStatus === source.status) return null;
  return {
    status: toStatus,
    finalDecision: finalDecisionAfterPersonSets(toStatus, source.finalDecision),
    personDecisions: {
      create: {
        fromStatus: source.status,
        toStatus,
        ...(decidedBy && { decidedBy }),
        ...(why.reason && { reason: why.reason }),
        ...(why.note && { note: why.note }),
      },
    },
  };
}

// Papers whose full text has been read: a decision on title and abstract to keep them
// does not send them back
const PAST_THE_ABSTRACT: SourceStatus[] = [
  "INCLUDED",
  "READY_FOR_CLASSIFICATION",
  "ANALYZING_CLASSIFICATION",
  "CLASSIFYING",
  "CLASSIFIED",
];

/**
 * What a person's reading of title and abstract does to a paper: it goes on to the full
 * text when included or uncertain, and is out when excluded. Unlike a change of status
 * it is logged also when the status stays the same, because the person has now decided.
 */
export function personReadingChange(
  source: { status: SourceStatus; hasPdf: boolean },
  decision: "INCLUDE" | "UNCERTAIN" | "EXCLUDE",
  why: { reason?: string | null; note?: string | null },
  decidedBy: string | null = null,
) {
  const out = decision === "EXCLUDE";
  const past = !out && PAST_THE_ABSTRACT.includes(source.status);
  const toStatus: SourceStatus = out ? "EXCLUDED" : past ? source.status : "PENDING";
  const words = [
    out
      ? "Excluded by a person"
      : decision === "INCLUDE"
        ? "Kept by a person"
        : "Kept by a person, uncertain",
    why.reason ? `(${why.reason})` : null,
  ].filter(Boolean);
  return {
    ...(!past && {
      status: toStatus,
      finalDecision: out ? ("EXCLUDE" as const) : null,
      needsPdf: !out && !source.hasPdf,
      decisionMadeAt: new Date(),
      decisionRationale: `${words.join(" ")}${why.note ? `: ${why.note}` : ""}`,
    }),
    personDecisions: {
      create: {
        fromStatus: source.status,
        toStatus,
        ...(decidedBy && { decidedBy }),
        ...(why.reason && { reason: why.reason }),
        ...(why.note && { note: why.note }),
      },
    },
  };
}
