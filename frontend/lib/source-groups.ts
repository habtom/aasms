/**
 * The groups the Sources page and the study overview sort papers into. Kept in one
 * place, so that a paper never counts as included on one page and as open on another.
 */

export interface GroupedSource {
  status: string;
  finalDecision?: string | null;
  needsPdf?: boolean | null;
  hasPdf?: boolean | null;
}

const PENDING_STATUSES = ["PENDING", "PENDING_METADATA", "EXTRACTING_METADATA"];
const ANALYZING_STATUSES = [
  "READY_FOR_ANALYSIS",
  "READY_FOR_CLASSIFICATION",
  "ANALYZING",
  "ANALYZING_INCLUSION",
  "ANALYZING_CLASSIFICATION",
  "CLASSIFYING",
];
const INCLUDED_STATUSES = ["ANALYZED", "INCLUDED", "CLASSIFIED"];

export const isExcluded = (s: GroupedSource) =>
  s.finalDecision === "EXCLUDE" || s.status === "EXCLUDED";

/** The tool reached no decision and no person has settled the paper yet. */
export const needsReview = (s: GroupedSource) => s.status === "NEEDS_REVIEW" && !s.finalDecision;

/** Settled as part of the study: decided, or past the full-text steps. */
export const isIncluded = (s: GroupedSource) =>
  s.finalDecision === "INCLUDE" || (!s.finalDecision && INCLUDED_STATUSES.includes(s.status));

/** Kept by the title and abstract screening, but its PDF is missing. */
export const needsPdf = (s: GroupedSource) => Boolean(s.needsPdf);

/** Kept, with what the full-text step needs. */
export const isPending = (s: GroupedSource) => PENDING_STATUSES.includes(s.status) && !s.needsPdf;

export const isAnalyzing = (s: GroupedSource) => ANALYZING_STATUSES.includes(s.status);

/**
 * Where a paper stands, in the words of the tabs and counts. A paper that passed the
 * title and abstract screening, or that a person kept, is "Kept" until its full text has
 * been read.
 */
export function statusWords(s: GroupedSource & { screeningVerdict?: string | null }): string {
  if (isExcluded(s)) return "Excluded";
  if (s.status === "CLASSIFIED") return "Classified";
  if (isIncluded(s)) return "Included";
  switch (s.status) {
    case "NEEDS_REVIEW":
      return "Needs review";
    case "PENDING":
      return s.needsPdf || s.screeningVerdict ? "Kept" : "Pending";
    case "ANALYZING_INCLUSION":
      return "Not screened yet";
    case "READY_FOR_ANALYSIS":
      return "Ready to screen";
    case "READY_FOR_CLASSIFICATION":
      return "Ready to classify";
    case "ANALYZING_CLASSIFICATION":
    case "CLASSIFYING":
      return "Being classified";
    case "EXTRACTING_METADATA":
    case "PENDING_METADATA":
      return "Metadata to check";
    default:
      return "Being analyzed";
  }
}

/** Papers a PDF is worth looking for: excluded ones are skipped. */
export const missesPdf = (s: GroupedSource) => !s.hasPdf && !isExcluded(s);
