import { prisma } from "@/lib/db";
import { CONSENSUS } from "@/lib/agreement";
import { needsCheck } from "@/lib/classification";
import { papersWithoutText } from "@/lib/services/texts/read";
import { needsReview } from "@/lib/source-groups";
import { stepOf } from "@/lib/study-flow";

/** How far a study is, step by step after the mapping process, and what comes next. */
export interface StudyStep {
  key:
    | "plan"
    | "collect"
    | "pilot"
    | "abstract"
    | "fullText"
    | "snowball"
    | "classify"
    | "results"
    | "report";
  label: string;
  /** Makes the study more reliable, but nothing waits for it */
  optional?: boolean;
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
  /** People who decided on papers on their own, and on how many: the pilot of the criteria */
  readers: { name: string; papers: number }[];
  /** Rounds of snowballing, and whether the last one is closed */
  rounds: number;
  roundOpen: boolean;
  /** Still to be screened on title and abstract, by the tool or because metadata are open */
  notScreened: number;
  /** Left open by the title and abstract screening, for a person */
  abstractReview: number;
  /** Kept, with their text at hand, or still without it */
  textReady: number;
  textMissing: number;
  /** Kept, with a stored file that holds no text: no model is asked about them */
  withoutText: number;
  /** Left open by the full-text screening, for a person */
  textReview: number;
  /** Excluded on their text */
  textExcluded: number;
  included: number;
  classified: number;
  /** Answers of the classification that a person should look at */
  toCheck: number;
}

const count = (n: number) => n.toLocaleString("en-US");
const papers = (n: number) => `${count(n)} ${n === 1 ? "paper" : "papers"}`;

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

  const read = Math.max(0, ...c.readers.map((r) => r.papers));
  steps.push({
    key: "pilot",
    label: "Pilot of the criteria",
    optional: true,
    state: c.readers.length > 0 ? "done" : "waiting",
    detail:
      c.readers.length > 0
        ? `${c.readers.map((r) => r.name).join(" and ")} decided on up to ${papers(read)} on their own`
        : "One or two people decide on a sample, and are compared with each other and the tool",
    done: null,
    total: null,
    next:
      c.papers === 0
        ? null
        : c.readers.length > 0
          ? { text: "See the comparison", href: "screening#person" }
          : { text: "Draw a sample to read", href: "read" },
  });

  const abstractOpen = c.notScreened + c.abstractReview;
  steps.push({
    key: "abstract",
    label: "Title and abstract",
    state: c.papers === 0 ? "waiting" : abstractOpen > 0 ? "active" : "done",
    detail:
      c.papers === 0 ? "" : `${count(c.papers - abstractOpen)} of ${papers(c.papers)} decided`,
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
  const textTotal = textDone + c.textReady + c.textMissing + c.withoutText + c.textReview;
  steps.push({
    key: "fullText",
    label: "Full text",
    state: textTotal === 0 ? "waiting" : textDone < textTotal ? "active" : "done",
    detail:
      textTotal === 0
        ? "No paper has passed title and abstract yet"
        : `${count(textDone)} of ${papers(textTotal)} decided, ${count(c.included)} included` +
          (c.textMissing > 0 ? `, ${count(c.textMissing)} without a PDF` : "") +
          (c.withoutText > 0 ? `, ${count(c.withoutText)} with a file that holds no text` : ""),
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
                href: "sources/pdfs",
              }
            : c.withoutText > 0
              ? { text: `See ${papers(c.withoutText)} without text`, href: "sources/pdfs" }
              : null,
  });

  steps.push({
    key: "snowball",
    label: "Snowballing",
    optional: true,
    state: c.rounds === 0 ? "waiting" : c.roundOpen ? "active" : "done",
    detail:
      c.rounds === 0
        ? "What the included papers cite, and what cites them"
        : `${c.rounds} ${c.rounds === 1 ? "round" : "rounds"}` +
          (c.roundOpen ? ", the last one still open" : ""),
    done: null,
    total: null,
    next:
      c.included === 0
        ? null
        : c.rounds === 0
          ? { text: `Start from ${papers(c.included)}`, href: "snowballing" }
          : c.roundOpen
            ? { text: `Go on with round ${c.rounds}`, href: "snowballing" }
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
        : `${count(c.classified)} of ${papers(c.included)} classified` +
          (c.toCheck > 0
            ? `, ${count(c.toCheck)} ${c.toCheck === 1 ? "answer" : "answers"} to check`
            : ""),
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
              ? {
                  text: `Check ${count(c.toCheck)} ${c.toCheck === 1 ? "answer" : "answers"}`,
                  href: "classification/check",
                }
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
  steps.push({
    key: "report",
    label: "Report",
    state: "waiting",
    detail: "The method checklist, the threats to validity, and the tables for the paper",
    done: null,
    total: null,
    next: c.papers > 0 ? { text: "Go through the checklist", href: "method" } : null,
  });
  return steps;
}

export async function studyProgress(studyId: string): Promise<StudyStep[] | null> {
  const [study, sources, withoutText, readers, rounds] = await Promise.all([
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
        id: true,
        status: true,
        finalDecision: true,
        needsPdf: true,
        hasPdf: true,
        screeningVerdict: true,
        fullTextVerdict: true,
        storagePath: true,
        personDecisions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { fromStatus: true, toStatus: true, stage: true },
        },
        analysis: {
          select: {
            facetResults: { select: { review: true, isManual: true, checkedAt: true } },
          },
        },
      },
    }),
    papersWithoutText(studyId),
    prisma.referenceDecision.groupBy({
      by: ["rater"],
      where: { studyId, rater: { not: CONSENSUS } },
      _count: { rater: true },
      orderBy: { rater: "asc" },
    }),
    prisma.snowballRound.findMany({
      where: { studyId },
      orderBy: { number: "asc" },
      select: {
        _count: {
          select: {
            candidates: { where: { state: "OPEN" } },
            seeds: { where: { lookedUpAt: null } },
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
    readers: readers.map((r) => ({ name: r.rater, papers: r._count.rater })),
    rounds: rounds.length,
    roundOpen: (rounds.at(-1)?._count.candidates ?? 0) + (rounds.at(-1)?._count.seeds ?? 0) > 0,
    notScreened: 0,
    abstractReview: 0,
    textReady: 0,
    textMissing: 0,
    withoutText: 0,
    textReview: 0,
    textExcluded: 0,
    included: 0,
    classified: 0,
    toCheck: 0,
  };
  // The same step for a paper here as in the flow diagram
  for (const s of sources) {
    switch (stepOf({ ...s, person: s.personDecisions[0] ?? null })) {
      case "waiting":
        if (needsReview(s)) c.abstractReview++;
        else c.notScreened++;
        break;
      case "textMissing":
        c.textMissing++;
        break;
      case "textOpen":
        if (needsReview(s)) c.textReview++;
        else if (withoutText.has(s.id)) c.withoutText++;
        else c.textReady++;
        break;
      case "outOnText":
        c.textExcluded++;
        break;
      case "included": {
        c.included++;
        const results = s.analysis?.facetResults ?? [];
        if (results.length > 0) c.classified++;
        c.toCheck += results.filter(needsCheck).length;
      }
    }
  }
  return studySteps(c);
}
