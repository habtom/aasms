import type { Decision, DecisionStage, SourceStatus } from "@prisma/client";

// Papers whose full text has been read, or that were taken as included without it
const PAST_THE_ABSTRACT: SourceStatus[] = [
  "INCLUDED",
  "READY_FOR_CLASSIFICATION",
  "ANALYZING_CLASSIFICATION",
  "CLASSIFYING",
  "CLASSIFIED",
];

/** What a decision on a paper rests on when the person does not say: how far it has come. */
export const stageOf = (source: {
  status: SourceStatus;
  fullTextVerdict?: string | null;
}): DecisionStage =>
  source.fullTextVerdict || PAST_THE_ABSTRACT.includes(source.status) ? "FULL_TEXT" : "ABSTRACT";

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
  source: {
    status: SourceStatus;
    finalDecision: Decision | null;
    fullTextVerdict?: string | null;
  },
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
        stage: stageOf(source),
        ...(decidedBy && { decidedBy }),
        ...(why.reason && { reason: why.reason }),
        ...(why.note && { note: why.note }),
      },
    },
  };
}

const PLACED = {
  INCLUDED: "Included by a person",
  EXCLUDED: "Excluded by a person",
  PENDING: "Kept by a person",
  NEEDS_REVIEW: "Left open by a person",
} as const;

/**
 * What a person says on a paper's own page: included, excluded, kept for the full text, or
 * open. It settles the final decision and is logged even when the status stays the same,
 * because from now on it is the person's word.
 */
export function personPlacement(
  source: { status: SourceStatus; hasPdf: boolean; fullTextVerdict?: string | null },
  status: keyof typeof PLACED,
  why: { reason?: string | null; note?: string | null; stage?: DecisionStage | null },
  decidedBy: string | null = null,
) {
  return {
    // A classified paper that a person includes stays classified
    status: status === "INCLUDED" && source.status === "CLASSIFIED" ? source.status : status,
    finalDecision:
      status === "INCLUDED"
        ? ("INCLUDE" as const)
        : status === "EXCLUDED"
          ? ("EXCLUDE" as const)
          : null,
    needsPdf: status === "PENDING" && !source.hasPdf,
    decisionMadeAt: new Date(),
    decisionRationale: `${PLACED[status]}${why.reason ? ` (${why.reason})` : ""}${why.note ? `: ${why.note}` : ""}`,
    personDecisions: {
      create: {
        fromStatus: source.status,
        toStatus: status,
        stage: why.stage ?? stageOf(source),
        ...(decidedBy && { decidedBy }),
        ...(why.reason && { reason: why.reason }),
        ...(why.note && { note: why.note }),
      },
    },
  };
}

/**
 * What a person's reading of title and abstract does to a paper: it goes on to the full
 * text when included or uncertain, and is out when excluded. A paper that the full-text
 * screening left open is included or out; uncertain, it stays open. Unlike a change of
 * status all of this is logged also when the status stays the same, because the person has
 * now decided.
 */
export function personReadingChange(
  source: { status: SourceStatus; hasPdf: boolean; fullTextVerdict?: string | null },
  decision: "INCLUDE" | "UNCERTAIN" | "EXCLUDE",
  why: { reason?: string | null; note?: string | null },
  decidedBy: string | null = null,
) {
  const out = decision === "EXCLUDE";
  const onText = source.status === "NEEDS_REVIEW" && Boolean(source.fullTextVerdict);
  // A decision on title and abstract to keep a paper that is past them does not send it back
  const past =
    !out && (PAST_THE_ABSTRACT.includes(source.status) || (onText && decision === "UNCERTAIN"));
  const included = onText && decision === "INCLUDE";
  const toStatus: SourceStatus = out
    ? "EXCLUDED"
    : included
      ? "INCLUDED"
      : past
        ? source.status
        : "PENDING";
  const words = [
    out
      ? "Excluded by a person"
      : included
        ? "Included by a person on its full text"
        : decision === "INCLUDE"
          ? "Kept by a person"
          : "Kept by a person, uncertain",
    why.reason ? `(${why.reason})` : null,
  ].filter(Boolean);
  return {
    ...(!past && {
      status: toStatus,
      finalDecision: out ? ("EXCLUDE" as const) : included ? ("INCLUDE" as const) : null,
      needsPdf: !out && !included && !source.hasPdf,
      decisionMadeAt: new Date(),
      decisionRationale: `${words.join(" ")}${why.note ? `: ${why.note}` : ""}`,
    }),
    personDecisions: {
      create: {
        fromStatus: source.status,
        toStatus,
        stage: onText ? ("FULL_TEXT" as const) : ("ABSTRACT" as const),
        ...(decidedBy && { decidedBy }),
        ...(why.reason && { reason: why.reason }),
        ...(why.note && { note: why.note }),
      },
    },
  };
}
