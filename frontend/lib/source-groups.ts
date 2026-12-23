import type { Prisma } from "@prisma/client";

/**
 * The groups the Sources page and the study overview sort papers into. Kept in one
 * place, so that a paper never counts as included on one page and as open on another.
 */

export interface GroupedSource {
  type?: string;
  status: string;
  finalDecision?: string | null;
  needsPdf?: boolean | null;
  hasPdf?: boolean | null;
  /**
   * Its stored file was read and holds no text: a scan, a locked or damaged PDF. Worked out
   * in the server from what is kept of the paper's text (`holdsNoText`), for the lists.
   */
  withoutText?: boolean | null;
}

const PENDING_STATUSES = ["PENDING", "PENDING_METADATA", "EXTRACTING_METADATA"];
const ANALYZING_STATUSES = ["READY_FOR_ANALYSIS", "ANALYZING", "ANALYZING_INCLUSION"];
const INCLUDED_STATUSES = [
  "ANALYZED",
  "INCLUDED",
  "READY_FOR_CLASSIFICATION",
  "ANALYZING_CLASSIFICATION",
  "CLASSIFYING",
  "CLASSIFIED",
] as const;

export const isExcluded = (s: GroupedSource) =>
  s.finalDecision === "EXCLUDE" || s.status === "EXCLUDED";

/** The tool reached no decision and no person has settled the paper yet. */
export const needsReview = (s: GroupedSource) => s.status === "NEEDS_REVIEW" && !s.finalDecision;

/** Settled as part of the study: decided, or past the full-text steps. */
export const isIncluded = (s: GroupedSource) =>
  !isExcluded(s) &&
  (s.finalDecision === "INCLUDE" || (INCLUDED_STATUSES as readonly string[]).includes(s.status));

/** The same two groups as conditions of a database query. */
export const EXCLUDED_WHERE = {
  OR: [{ finalDecision: "EXCLUDE" }, { status: "EXCLUDED" }],
} satisfies Prisma.SourceWhereInput;
export const INCLUDED_WHERE = {
  status: { not: "EXCLUDED" },
  OR: [
    { finalDecision: "INCLUDE" },
    { finalDecision: null, status: { in: [...INCLUDED_STATUSES] } },
  ],
} satisfies Prisma.SourceWhereInput;

/** Not screened yet, or being screened. */
export const isAnalyzing = (s: GroupedSource) => ANALYZING_STATUSES.includes(s.status);

/** Kept by the title and abstract screening, but its PDF is missing. */
export const needsPdf = (s: GroupedSource) =>
  Boolean(s.needsPdf) && !isExcluded(s) && !isAnalyzing(s);

/** Kept, with what the full-text step needs. */
export const isPending = (s: GroupedSource) => PENDING_STATUSES.includes(s.status) && !s.needsPdf;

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
    case "EXTRACTING_METADATA":
    case "PENDING_METADATA":
      return "Metadata to check";
    default:
      return "Being analyzed";
  }
}

/** Whether there is more to read than the abstract: a stored PDF or web page. */
export const hasText = (s: { hasPdf?: boolean | null; storagePath?: string | null }) =>
  Boolean(s.storagePath) && (Boolean(s.hasPdf) || /\.(html|txt)$/i.test(s.storagePath!));

/** Kept, with a stored file: the full-text screening is the next step. */
const keptWithFile = (s: GroupedSource & { storagePath?: string | null }) =>
  s.status === "PENDING" && !s.finalDecision && !s.needsPdf && hasText(s);

/** Kept, and ready for the full-text screening: there is a text to read. */
export const readyForFullText = (s: GroupedSource & { storagePath?: string | null }) =>
  keptWithFile(s) && !s.withoutText;

/**
 * Kept, but the stored file holds no text. No model is asked about such a file: the paper
 * waits for a copy with text, or for a person who reads it and decides.
 */
export const waitsWithoutText = (s: GroupedSource & { storagePath?: string | null }) =>
  keptWithFile(s) && Boolean(s.withoutText);

/** Passed title and abstract, but there is no text to read: its PDF has to be found. */
export const missesPdf = (s: GroupedSource & { storagePath?: string | null }) =>
  (s.type ?? "PDF") === "PDF" && !hasText(s) && (needsPdf(s) || isIncluded(s));
