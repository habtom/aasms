/**
 * How the papers came through the study, for the flow diagram: from the databases and
 * other routes through title and abstract and the full text to what is included, after
 * the PRISMA 2020 diagram. Every paper stands at exactly one step, so the numbers add up.
 */
import {
  hasText,
  isAnalyzing,
  isExcluded,
  isIncluded,
  type GroupedSource,
} from "@/lib/source-groups";
import type { ExclusionReason } from "@/types/analysis";

export type FlowStep =
  | "waiting" // not screened yet, or left open on title and abstract
  | "outOnAbstract"
  | "textMissing"
  | "textOpen" // its full text is stored but not decided on
  | "outOnText"
  | "included";

export interface FlowPaper extends GroupedSource {
  id: string;
  storagePath?: string | null;
  screeningVerdict?: string | null;
  fullTextVerdict?: string | null;
  /** The last decision a person made on the paper */
  person: { fromStatus: string | null; toStatus: string; stage: string | null } | null;
}

const PAST_THE_ABSTRACT = [
  "INCLUDED",
  "READY_FOR_CLASSIFICATION",
  "ANALYZING_CLASSIFICATION",
  "CLASSIFYING",
  "CLASSIFIED",
];

export const excludedByPerson = (paper: FlowPaper) => paper.person?.toStatus === "EXCLUDED";

function excludedOnText(paper: FlowPaper) {
  if (excludedByPerson(paper) && paper.person!.stage) return paper.person!.stage === "FULL_TEXT";
  return (
    Boolean(paper.fullTextVerdict) || PAST_THE_ABSTRACT.includes(paper.person?.fromStatus ?? "")
  );
}

export function stepOf(paper: FlowPaper): FlowStep {
  if (isExcluded(paper)) return excludedOnText(paper) ? "outOnText" : "outOnAbstract";
  if (isIncluded(paper)) return "included";
  if (paper.status === "NEEDS_REVIEW") return paper.fullTextVerdict ? "textOpen" : "waiting";
  // Added by hand and not looked at by anyone yet
  const untouched = !paper.screeningVerdict && !paper.person && !paper.needsPdf;
  if (isAnalyzing(paper) || paper.status !== "PENDING" || untouched) return "waiting";
  return hasText(paper) ? "textOpen" : "textMissing";
}

export interface FlowExclusions {
  papers: number;
  byTool: number;
  byPerson: number;
  /** Each paper once, under its first reason */
  reasons: ExclusionReason[];
}

/** The numbers of one column of the diagram. */
export interface FlowColumn {
  identified: { label: string; records: number }[];
  /** Found by snowballing, but nobody has gone through them yet */
  open: number;
  duplicates: number;
  /** Not taken into the study, or taken out again, for another reason */
  removed: number;
  /** Decided on title and abstract, and those still to decide */
  screened: number;
  waiting: number;
  outOnAbstract: FlowExclusions;
  /** Kept on title and abstract: their full text is needed */
  sought: number;
  textMissing: number;
  assessed: number;
  textOpen: number;
  outOnText: FlowExclusions;
  included: number;
}

export interface StudyFlow {
  /** The databases; without any import, the papers added by hand */
  main: FlowColumn;
  /** Snowballing, and papers added by hand next to an import; null when there are none */
  others: FlowColumn | null;
  included: number;
  classified: number;
  /** The reasons of all excluded papers by step, for the table under the diagram */
  reasons: { reason: ExclusionReason; onAbstract: number; onText: number }[];
}

/** One column's numbers from its papers and what was found before the screening. */
export function flowColumn(
  papers: FlowPaper[],
  before: Pick<FlowColumn, "identified" | "open" | "duplicates" | "removed">,
  reasonsOf: (papers: FlowPaper[]) => ExclusionReason[],
): FlowColumn {
  const at = (step: FlowStep) => papers.filter((p) => stepOf(p) === step);
  const exclusions = (out: FlowPaper[]): FlowExclusions => {
    const byPerson = out.filter(excludedByPerson).length;
    return {
      papers: out.length,
      byTool: out.length - byPerson,
      byPerson,
      reasons: reasonsOf(out),
    };
  };
  const waiting = at("waiting").length;
  const outOnAbstract = exclusions(at("outOnAbstract"));
  const outOnText = exclusions(at("outOnText"));
  const textMissing = at("textMissing").length;
  const textOpen = at("textOpen").length;
  const included = at("included").length;
  const screened = papers.length - waiting;
  return {
    ...before,
    screened,
    waiting,
    outOnAbstract,
    sought: screened - outOnAbstract.papers,
    textMissing,
    assessed: outOnText.papers + included,
    textOpen,
    outOnText,
    included,
  };
}

/** The databases of the import form, as readers know them. */
export const DATABASE_NAMES: Record<string, string> = {
  IEEE: "IEEE Xplore",
  ACM: "ACM Digital Library",
  SCOPUS: "Scopus",
  CSV: "Another database",
};
