import { prisma } from "@/lib/db";
import { needsCheck } from "@/lib/classification";
import { isExcluded, isIncluded, needsReview, readyForFullText } from "@/lib/source-groups";

/** How far a study is, step by step after the mapping process, and what comes next. */
export interface StudyStep {
  key: "plan" | "collect" | "abstract" | "fullText" | "classify" | "results";
  label: string;
  state: "waiting" | "active" | "done";
  detail: string;
  /** Papers dealt with, and all there are for this step; null where papers do not count */
  done: number | null;
  total: number | null;
  next: { text: string; href: string } | null;
}

export interface ProgressCounts {
  questions: number;
  criteria: number;
  facets: number;
  papers: number;
  /** Still to be screened on title and abstract, by the tool or because metadata are open */
  notScreened: number;
  /** Left open by the title and abstract screening, for a person */
  abstractReview: number;
  /** Kept, with their text at hand, or still without it */
  textReady: number;
  textMissing: number;
  /** Left open by the full-text screening, for a person */
  textReview: number;
  /** Excluded on their text */
  textExcluded: number;
  included: number;
  classified: number;
  /** Answers of the classification that a person should look at */
  toCheck: number;
}

const papers = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "paper" : "papers"}`;

export function studySteps(c: ProgressCounts): StudyStep[] {
  const steps: StudyStep[] = [];
  const planned = c.questions > 0 && c.criteria > 0;
  steps.push({
    key: "plan",
    label: "Plan",
    state: planned ? "done" : "active",
    detail: `${c.questions} research ${c.questions === 1 ? "question" : "questions"}, ${c.criteria} criteria, ${c.facets} ${c.facets === 1 ? "facet" : "facets"}`,
    done: null,
    total: null,
    next: planned ? null : { text: "Write the questions and criteria", href: "parameters" },
  });
  steps.push({
    key: "collect",
    label: "Collect",
    state: c.papers > 0 ? "done" : "waiting",
    detail: c.papers > 0 ? `${papers(c.papers)} without duplicates` : "No papers yet",
    done: null,
    total: null,
    next: c.papers > 0 || !planned ? null : { text: "Import papers", href: "sources/add" },
  });

  const abstractOpen = c.notScreened + c.abstractReview;
  steps.push({
    key: "abstract",
    label: "Title and abstract",
    state: c.papers === 0 ? "waiting" : abstractOpen > 0 ? "active" : "done",
    detail: c.papers === 0 ? "" : `${c.papers - abstractOpen} of ${papers(c.papers)} decided`,
    done: c.papers - abstractOpen,
    total: c.papers,
    next:
      c.notScreened > 0
        ? { text: `Screen ${papers(c.notScreened)}`, href: "sources" }
        : c.abstractReview > 0
          ? {
              text: `Read ${papers(c.abstractReview)} the tool left open`,
              href: "read/papers?open=1",
            }
          : null,
  });

  const textDone = c.included + c.textExcluded;
  const textTotal = textDone + c.textReady + c.textMissing + c.textReview;
  steps.push({
    key: "fullText",
    label: "Full text",
    state: textTotal === 0 ? "waiting" : textDone < textTotal ? "active" : "done",
    detail:
      textTotal === 0
        ? "No paper has passed title and abstract yet"
        : `${textDone} of ${papers(textTotal)} decided, ${c.included} included` +
          (c.textMissing > 0 ? `, ${c.textMissing} without a PDF` : ""),
    done: textDone,
    total: textTotal,
    next:
      c.textReview > 0
        ? { text: `Read ${papers(c.textReview)} the tool left open`, href: "read/papers?open=1" }
        : c.textReady > 0
          ? {
              text: `Screen the text of ${papers(c.textReady)}`,
              href: "sources?filter=pending",
            }
          : c.textMissing > 0
            ? {
                text: `Get the PDFs of ${papers(c.textMissing)}`,
                href: "sources?filter=needs_pdf",
              }
            : null,
  });

  const unclassified = c.included - c.classified;
  steps.push({
    key: "classify",
    label: "Classification",
    state:
      c.included === 0
        ? "waiting"
        : unclassified > 0 || c.toCheck > 0 || c.facets === 0
          ? "active"
          : "done",
    detail:
      c.included === 0
        ? "No included paper yet"
        : `${c.classified} of ${papers(c.included)} classified` +
          (c.toCheck > 0 ? `, ${c.toCheck} answers to check` : ""),
    done: c.classified,
    total: c.included,
    next:
      c.included === 0
        ? null
        : c.facets === 0
          ? { text: "Set up the scheme", href: "classification" }
          : unclassified > 0
            ? { text: `Classify ${papers(unclassified)}`, href: "classification" }
            : c.toCheck > 0
              ? { text: `Check ${c.toCheck} answers`, href: "classification/check" }
              : null,
  });
  steps.push({
    key: "results",
    label: "Results",
    state: c.classified === 0 ? "waiting" : unclassified > 0 || c.toCheck > 0 ? "active" : "done",
    detail:
      c.classified === 0
        ? "They come with the first classified papers"
        : unclassified > 0
          ? `Preliminary: ${unclassified} included ${unclassified === 1 ? "paper is" : "papers are"} not classified yet`
          : `The map of ${papers(c.included)}`,
    done: null,
    total: null,
    next: c.classified > 0 ? { text: "See the map", href: "analysis" } : null,
  });
  return steps;
}

const NOT_SCREENED = [
  "ANALYZING_INCLUSION",
  "ANALYZING",
  "READY_FOR_ANALYSIS",
  "PENDING_METADATA",
  "EXTRACTING_METADATA",
];

export async function studyProgress(studyId: string): Promise<StudyStep[] | null> {
  const [study, sources] = await Promise.all([
    prisma.study.findUnique({
      where: { id: studyId },
      select: {
        parameters: {
          select: { _count: { select: { inclusionCriteria: true, exclusionCriteria: true } } },
        },
        _count: { select: { researchQuestions: true, facets: true } },
      },
    }),
    prisma.source.findMany({
      where: { studyId },
      select: {
        status: true,
        finalDecision: true,
        needsPdf: true,
        hasPdf: true,
        screeningVerdict: true,
        fullTextVerdict: true,
        storagePath: true,
        analysis: {
          select: {
            facetResults: { select: { review: true, isManual: true, checkedAt: true } },
          },
        },
      },
    }),
  ]);
  if (!study) return null;
  const criteria = study.parameters?._count;
  const c: ProgressCounts = {
    questions: study._count.researchQuestions,
    criteria: (criteria?.inclusionCriteria ?? 0) + (criteria?.exclusionCriteria ?? 0),
    facets: study._count.facets,
    papers: sources.length,
    notScreened: 0,
    abstractReview: 0,
    textReady: 0,
    textMissing: 0,
    textReview: 0,
    textExcluded: 0,
    included: 0,
    classified: 0,
    toCheck: 0,
  };
  for (const s of sources) {
    if (isExcluded(s)) {
      if (s.fullTextVerdict !== null) c.textExcluded++;
    } else if (isIncluded(s)) {
      c.included++;
      const results = s.analysis?.facetResults ?? [];
      if (results.length > 0) c.classified++;
      c.toCheck += results.filter(needsCheck).length;
    } else if (needsReview(s)) {
      if (s.fullTextVerdict !== null) c.textReview++;
      else c.abstractReview++;
    } else if (NOT_SCREENED.includes(s.status)) {
      c.notScreened++;
    } else if (readyForFullText(s)) {
      c.textReady++;
    } else {
      c.textMissing++;
    }
  }
  return studySteps(c);
}
