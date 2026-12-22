/**
 * Drafts of answers to the research questions. The app counts, a model puts the counts into
 * words, and the python service looks up every number of a draft in the tables it was
 * written from. Papers are cited by their number in the appendix table (P1, P2, ...).
 */
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { crossTab } from "@/lib/services/analysis/crosstab-service";
import {
  loadStudyMap,
  type MapFacet,
  type StudyMap,
} from "@/lib/services/analysis/dimension-utils";
import { frequency } from "@/lib/services/analysis/frequency-service";
import { timeSeries } from "@/lib/services/analysis/timeseries-service";
import type { DimensionConfig } from "@/types/analysis";

// Enough to write from; a longer table only makes the draft vaguer
const MAX_ROWS = 20;
const MAX_CROSSED = 15;
const MAX_CROSSINGS = 3;
const QUOTES_PER_ROW = 2;
const MAX_QUOTE = 240;

// Type aliases, not interfaces, so that they can be stored in a Json column
export type RQAnswer = {
  questionId: string;
  question: string;
  answer: string;
  findings: string[];
  limits: string[];
  /** The papers cited, by the number the draft gives them */
  papers: Record<string, string>;
  /** Numbers and papers in the draft that are not in what it was written from */
  unknownNumbers: string[];
  unknownPapers: string[];
  /** The facets it was written from, and whether they are linked to the question */
  facets: string[];
  linked: boolean;
};
type Stored = { answers: RQAnswer[]; basis: string };

export class AnswersError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const ofFacet = (facet: MapFacet): DimensionConfig => ({ type: "facet", facetId: facet.id });

/** What the drafts are written from: per question the counts of its facets. */
export async function answerBasis(studyId: string) {
  const [study, map, results] = await Promise.all([
    prisma.study.findUnique({
      where: { id: studyId },
      select: {
        researchQuestions: {
          orderBy: { order: "asc" },
          select: { id: true, question: true, facets: { select: { facetId: true } } },
        },
        facets: { select: { id: true, description: true } },
      },
    }),
    loadStudyMap(studyId),
    prisma.facetResult.findMany({
      where: {
        facet: { studyId },
        outcome: "ASSIGNED",
        quoteFound: true,
        quote: { not: null },
      },
      select: {
        facetId: true,
        quote: true,
        checkedAt: true,
        analysis: { select: { sourceId: true } },
      },
    }),
  ]);
  if (!study) return null;
  const label = new Map(map.papers.map((p, i) => [p.id, `P${i + 1}`]));
  const quotes = new Map(results.map((r) => [`${r.facetId}|${r.analysis.sourceId}`, r]));
  const description = new Map(study.facets.map((f) => [f.id, f.description]));

  const tableOf = (facet: MapFacet) => {
    const counted = frequency(map, ofFacet(facet));
    return {
      name: facet.name,
      description: description.get(facet.id) ?? null,
      n: counted.total,
      without: counted.without,
      several: counted.multiClassification?.isMultiClass ?? false,
      rows: counted.items.slice(0, MAX_ROWS).map((item) => ({
        name: item.label,
        count: item.count,
        percentage: item.percentage,
        examples: item.sourceIds
          .flatMap((id) => {
            const found = quotes.get(`${facet.id}|${id}`);
            return found ? [{ id, ...found }] : [];
          })
          // Those a person has checked first
          .sort((a, b) => Number(a.checkedAt === null) - Number(b.checkedAt === null))
          .slice(0, QUOTES_PER_ROW)
          .map(({ id, quote }) => ({ paper: label.get(id)!, quote: quote!.slice(0, MAX_QUOTE) })),
      })),
    };
  };
  const years = timeSeries(map);
  const perYear = years.years.map((year, i) => ({ year, count: years.series[0].data[i] }));

  const questions = study.researchQuestions.map((q) => {
    const own = map.facets.filter((f) => q.facets.some((link) => link.facetId === f.id));
    const linked = own.length > 0;
    const facets = (linked ? own : map.facets).filter((f) => frequency(map, ofFacet(f)).total > 0);
    return {
      id: q.id,
      question: q.question,
      facets: facets.map((f) => f.name),
      linked,
      tables: facets.map(tableOf),
      crossings: crossingsOf(map, facets),
      years: perYear,
    };
  });
  return {
    questions,
    included: map.papers.length,
    label,
    /** Changes when a question or any number behind the drafts does */
    basis: createHash("sha256")
      .update(
        JSON.stringify([
          map.papers.length,
          questions.map((q) => [
            q.question,
            q.tables.map((t) => [t.name, t.n, t.rows.map((r) => [r.name, r.count])]),
          ]),
        ]),
      )
      .digest("hex")
      .slice(0, 16),
  };
}

function crossingsOf(map: StudyMap, facets: MapFacet[]) {
  const crossable = facets.filter(
    (f) => !f.concepts && f.labels.length > 1 && f.labels.length <= MAX_CROSSED,
  );
  return crossable
    .flatMap((rows, i) => crossable.slice(i + 1).map((columns) => ({ rows, columns })))
    .slice(0, MAX_CROSSINGS)
    .map(({ rows, columns }) => {
      const table = crossTab(map, ofFacet(rows), ofFacet(columns));
      const names = new Map([...rows.labels, ...columns.labels].map((l) => [l.id, l.label]));
      return {
        rows: rows.name,
        columns: columns.name,
        n: table.grandTotal,
        pairs: table.cells.length,
        empty: table.cells.filter((c) => c.count === 0).length,
        largest: [...table.cells]
          .filter((c) => c.count > 0)
          .sort((a, b) => b.count - a.count)
          .slice(0, 6)
          .map((c) => ({
            row: names.get(c.rowId)!,
            column: names.get(c.colId)!,
            count: c.count,
          })),
      };
    });
}

/** Drafts from before the numbers were checked, in today's form. */
type Old = {
  summaries?: {
    rq_id: string;
    question: string;
    summary: string;
    key_findings: string[];
    gaps: string[];
  }[];
};
const fromOld = (old: Old): Stored | null =>
  old.summaries?.length
    ? {
        basis: "",
        answers: old.summaries.map((s) => ({
          questionId: s.rq_id,
          question: s.question,
          answer: s.summary,
          findings: s.key_findings,
          limits: s.gaps,
          papers: {},
          unknownNumbers: [],
          unknownPapers: [],
          facets: [],
          linked: true,
        })),
      }
    : null;

/** The stored drafts, with the papers' numbers of today. Null when there are none. */
export async function storedAnswers(studyId: string) {
  const [study, basis] = await Promise.all([
    prisma.study.findUnique({
      where: { id: studyId },
      select: { rqSummaries: true, rqSummariesGeneratedAt: true },
    }),
    answerBasis(studyId),
  ]);
  if (!study || !basis) throw new AnswersError("Study not found", 404);
  const kept = study.rqSummaries as (Stored & Old) | null;
  const stored = kept?.answers ? kept : kept ? fromOld(kept) : null;
  const classified = basis.questions.some((q) => q.tables.length > 0);
  if (!stored) return { answers: null, classified, questions: basis.questions.length };

  // Papers that came in or went since would move the numbers of the appendix
  const renumber = (answer: RQAnswer): RQAnswer => {
    const now = (old: string) => {
      const id = answer.papers[old];
      return id === undefined ? old : (basis.label.get(id) ?? `${old}, no longer included`);
    };
    const text = (words: string) => words.replace(/\bP\d+\b/g, now);
    return {
      ...answer,
      answer: text(answer.answer),
      findings: answer.findings.map(text),
      limits: answer.limits.map(text),
      papers: Object.fromEntries(
        Object.values(answer.papers).flatMap((id) => {
          const label = basis.label.get(id);
          return label ? [[label, id]] : [];
        }),
      ),
    };
  };
  return {
    answers: stored.answers.map(renumber),
    draftedAt: study.rqSummariesGeneratedAt?.toISOString() ?? null,
    /** A question, or a number the drafts were written from, is another one now */
    outdated: stored.basis !== basis.basis,
    classified,
    questions: basis.questions.length,
  };
}
export type StoredAnswers = Awaited<ReturnType<typeof storedAnswers>>;

/** Drafts an answer to every question and stores them; all or none. */
export async function draftAnswers(studyId: string) {
  const basis = await answerBasis(studyId);
  if (!basis) throw new AnswersError("Study not found", 404);
  if (basis.questions.length === 0) {
    throw new AnswersError("Add research questions under Parameters first.");
  }
  const response = await fetch(`${PYTHON_SERVICE_URL}/api/rq-answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      included: basis.included,
      questions: basis.questions.map(({ facets: _facets, linked: _linked, ...q }) => q),
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.answers) {
    console.error("[rq-answers] the service failed", response.status, body);
    throw new AnswersError(
      `The drafts could not be written${body?.error ? `: ${body.error}` : "."}`,
      502,
    );
  }
  type Draft = {
    id: string;
    error?: string;
    answer: string;
    findings: string[];
    limits: string[];
    papers: string[];
    unknown_papers: string[];
    unknown_numbers: string[];
  };
  const drafts = body.answers as Draft[];
  const failed = drafts.filter((d) => d.error);
  if (failed.length > 0) {
    throw new AnswersError(
      `The draft failed for ${failed.length} of ${drafts.length} questions (${failed[0].error}). Nothing was changed.`,
      502,
    );
  }
  const sourceOf = new Map([...basis.label].map(([id, label]) => [label, id]));
  const answers = basis.questions.map((q): RQAnswer => {
    const draft = drafts.find((d) => d.id === q.id)!;
    return {
      questionId: q.id,
      question: q.question,
      answer: draft.answer,
      findings: draft.findings,
      limits: draft.limits,
      papers: Object.fromEntries(draft.papers.map((p) => [p, sourceOf.get(p)!])),
      unknownNumbers: draft.unknown_numbers,
      unknownPapers: draft.unknown_papers,
      facets: q.facets,
      linked: q.linked,
    };
  });
  const stored: Stored = { answers, basis: basis.basis };
  await prisma.study.update({
    where: { id: studyId },
    data: {
      rqSummaries: stored as unknown as Prisma.InputJsonValue,
      rqSummariesGeneratedAt: new Date(),
    },
  });
  return storedAnswers(studyId);
}
