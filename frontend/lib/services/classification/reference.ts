import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { kappaOfTable, pooledKappa } from "@/lib/agreement";
import { drawSample, newAuditSeed } from "@/lib/audit";
import { OUTCOME_WORDS, type ClassificationOutcome } from "@/lib/classification";
import type { Kappa } from "@/lib/evaluation";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import { facetView, personAnswer } from "./paper-facets";
import { isMetadataFacet, loadScheme, takesSeveral, type SchemeFacet } from "./scheme";
import { ClassificationError } from "./types";

/**
 * Classifying a random sample a second time: another person, or the same one some weeks
 * later, places the papers on the facets without seeing what the tool or anyone else said.
 * How far the two agree is the reliability of the extraction and classification
 * (Petersen et al. 2015, Table 8: additional reviewer, test-retest).
 */

/** The name under which the study's own classification takes part in a comparison. */
export const STUDY = "__study__";

/** Facets a person can answer by choosing categories; the rest is read from the record. */
export const comparable = (facet: SchemeFacet) =>
  facet.categories.length > 0 && !isMetadataFacet(facet);

export async function createClassificationSet(
  studyId: string,
  input: { name?: string; size: number; seed?: number },
  createdBy: string | null,
) {
  const sources = await prisma.source.findMany({
    where: { studyId, ...INCLUDED_WHERE },
    select: { id: true },
  });
  if (sources.length === 0) {
    throw new ClassificationError("The study has no included papers yet.");
  }
  const size = Math.min(input.size, sources.length);
  const seed = input.seed ?? newAuditSeed();
  const ids = drawSample(
    sources.map((s) => s.id),
    size,
    seed,
  );
  return prisma.reviewSet.create({
    data: {
      studyId,
      purpose: "CLASSIFICATION",
      name:
        input.name?.trim() ||
        (size === sources.length ? "All included papers" : `Sample of ${size}`),
      seed,
      population: sources.length,
      createdBy,
      papers: { create: ids.map((sourceId, position) => ({ sourceId, position })) },
    },
    select: { id: true, name: true, seed: true, population: true },
  });
}

/** The sets to classify a second time, with how far each person has come. */
export async function classificationSets(studyId: string) {
  const [sets, answers] = await Promise.all([
    prisma.reviewSet.findMany({
      where: { studyId, purpose: "CLASSIFICATION" },
      orderBy: { createdAt: "asc" },
      include: { papers: { select: { sourceId: true } } },
    }),
    prisma.referenceClassification.findMany({
      where: { studyId },
      distinct: ["sourceId", "rater"],
      select: { sourceId: true, rater: true },
    }),
  ]);
  const byRater = new Map<string, Set<string>>();
  for (const a of answers) {
    byRater.set(a.rater, (byRater.get(a.rater) ?? new Set()).add(a.sourceId));
  }
  return {
    raters: [...byRater]
      .map(([rater, ids]) => ({ rater, papers: ids.size }))
      .sort((a, b) => a.rater.localeCompare(b.rater)),
    sets: sets.map(({ papers, ...set }) => ({
      id: set.id,
      name: set.name,
      seed: set.seed,
      population: set.population,
      createdAt: set.createdAt.toISOString(),
      size: papers.length,
      progress: [...byRater]
        .map(([rater, ids]) => ({
          rater,
          done: papers.filter((p) => ids.has(p.sourceId)).length,
        }))
        .filter((p) => p.done > 0)
        .sort((a, b) => a.rater.localeCompare(b.rater)),
    })),
  };
}

/** One person's way through a set, with their own answers only. */
export async function classificationSetFor(studyId: string, setId: string, rater: string) {
  const [set, scheme] = await Promise.all([
    prisma.reviewSet.findFirst({
      where: { id: setId, studyId, purpose: "CLASSIFICATION" },
      include: {
        study: { select: { title: true } },
        papers: {
          orderBy: { position: "asc" },
          select: {
            source: {
              select: {
                id: true,
                title: true,
                abstract: true,
                authors: true,
                venue: true,
                publicationDate: true,
                doi: true,
                originalUrl: true,
                keywords: true,
                hasPdf: true,
                storagePath: true,
                referenceClassifications: { where: { rater } },
              },
            },
          },
        },
      },
    }),
    loadScheme(studyId),
  ]);
  if (!set) return null;
  return {
    id: set.id,
    study: set.study.title,
    name: set.name,
    facets: scheme.filter(comparable).map(facetView),
    papers: set.papers.map(({ source }) => ({
      id: source.id,
      title: source.title,
      abstract: source.abstract,
      authors: source.authors,
      venue: source.venue,
      year: source.publicationDate?.getUTCFullYear() ?? null,
      doi: source.doi,
      url: source.originalUrl,
      keywords: source.keywords,
      hasPdf: source.hasPdf && Boolean(source.storagePath),
      answers: source.referenceClassifications.map((a) => ({
        facetId: a.facetId,
        outcome: a.outcome,
        categoryIds: a.categoryIds,
        conditions: a.conditions as Record<string, boolean | null> | null,
        note: a.note,
      })),
    })),
  };
}
export type ClassificationSet = NonNullable<Awaited<ReturnType<typeof classificationSetFor>>>;

export const referenceSchema = z.object({
  sourceId: z.string(),
  rater: z.string().trim().min(1).max(100),
  seconds: z.number().min(0).max(7200).nullable().optional(),
  answers: z
    .array(
      z.object({
        facetId: z.string(),
        outcome: z.enum(["ASSIGNED", "NONE_FITS", "NOT_APPLICABLE", "UNCLEAR"]),
        categoryIds: z.array(z.string()).max(100).optional(),
        conditions: z.record(z.boolean().nullable()).nullable().optional(),
        note: z.string().max(2000).nullable().optional(),
      }),
    )
    .min(1),
});

/** Stores where a person places one paper, replacing their earlier answers on it. */
export async function saveReference(
  studyId: string,
  input: z.infer<typeof referenceSchema>,
  decidedBy: string | null,
) {
  if (input.rater === STUDY) throw new ClassificationError("Choose another name.");
  const [paper, scheme] = await Promise.all([
    prisma.source.findFirst({ where: { id: input.sourceId, studyId }, select: { id: true } }),
    loadScheme(studyId),
  ]);
  if (!paper) throw new ClassificationError("Paper not found", 404);
  const seconds = input.seconds == null ? null : Math.round(input.seconds);
  await prisma.$transaction(
    input.answers.map((given) => {
      const facet = scheme.find((f) => f.id === given.facetId);
      if (!facet) throw new ClassificationError("The scheme has changed. Reload the page.", 409);
      const answer = personAnswer(facet, { ...given, conditions: given.conditions ?? undefined });
      const data = {
        outcome: answer.outcome,
        categoryIds: answer.categoryIds,
        conditions: (answer.conditions ?? undefined) as Prisma.InputJsonObject | undefined,
        note: given.note?.trim() || null,
        decidedBy,
      };
      return prisma.referenceClassification.upsert({
        where: {
          sourceId_facetId_rater: {
            sourceId: paper.id,
            facetId: facet.id,
            rater: input.rater,
          },
        },
        create: {
          studyId,
          sourceId: paper.id,
          facetId: facet.id,
          rater: input.rater,
          ...data,
          seconds,
        },
        update: { ...data, ...(seconds !== null ? { seconds: { increment: seconds } } : {}) },
      });
    }),
  );
}

interface Placed {
  outcome: ClassificationOutcome;
  categoryIds: string[];
}

/** Everyone's answers by paper: a person's own, or those of the study's classification. */
async function answersOf(studyId: string, who: string, facetId: string) {
  const placed = new Map<string, Placed & { title: string }>();
  if (who !== STUDY) {
    const rows = await prisma.referenceClassification.findMany({
      where: { studyId, rater: who, facetId },
      select: {
        sourceId: true,
        outcome: true,
        categoryIds: true,
        source: { select: { title: true } },
      },
    });
    for (const r of rows) placed.set(r.sourceId, { ...r, title: r.source.title });
    return placed;
  }
  const results = await prisma.facetResult.findMany({
    where: { facetId, outcome: { not: "FAILED" }, analysis: { source: { studyId } } },
    select: {
      outcome: true,
      analysis: {
        select: {
          source: { select: { id: true, title: true } },
          classifications: {
            where: { facetId, categoryId: { not: null } },
            select: { categoryId: true },
          },
        },
      },
    },
  });
  for (const r of results) {
    placed.set(r.analysis.source.id, {
      outcome: r.outcome,
      categoryIds: r.analysis.classifications.map((c) => c.categoryId!),
      title: r.analysis.source.title,
    });
  }
  return placed;
}

export interface FacetAgreement {
  facetId: string;
  name: string;
  multiple: boolean;
  papers: number;
  /** Papers on which both gave exactly the same answer */
  same: number;
  kappa: Kappa | null;
  /** For facets that take several categories: one kappa over all of them */
  pooled: number | null;
  differences: { sourceId: string; title: string; first: string; second: string }[];
}

/** How far two sets of answers agree on one facet; papers only one of them has are left out. */
export function compareFacet(
  facet: {
    id: string;
    name: string;
    multiple: boolean;
    categories: { id: string; name: string }[];
  },
  first: Map<string, Placed & { title: string }>,
  second: Map<string, Placed & { title: string }>,
): FacetAgreement {
  const names = new Map(facet.categories.map((c) => [c.id, c.name]));
  const words = (p: Placed) =>
    p.categoryIds.length > 0
      ? p.categoryIds
          .map((id) => names.get(id) ?? "a removed category")
          .sort()
          .join(", ")
      : OUTCOME_WORDS[p.outcome];
  const both = [...first.keys()].filter((id) => second.has(id));
  const pairs = both.map((id) => ({ id, a: first.get(id)!, b: second.get(id)! }));
  const differences = pairs
    .filter(({ a, b }) => words(a) !== words(b))
    .map(({ id, a, b }) => ({ sourceId: id, title: a.title, first: words(a), second: words(b) }));

  let kappa: Kappa | null = null;
  let pooled: number | null = null;
  if (facet.multiple) {
    pooled = pooledKappa(
      facet.categories.map((c) => {
        const count = (inA: boolean, inB: boolean) =>
          pairs.filter(
            ({ a, b }) =>
              a.categoryIds.includes(c.id) === inA && b.categoryIds.includes(c.id) === inB,
          ).length;
        return [
          [count(true, true), count(true, false)],
          [count(false, true), count(false, false)],
        ];
      }),
    );
  } else {
    const answers = [...new Set(pairs.flatMap(({ a, b }) => [words(a), words(b)]))];
    kappa = kappaOfTable(
      answers.map((x) =>
        answers.map((y) => pairs.filter(({ a, b }) => words(a) === x && words(b) === y).length),
      ),
    );
  }
  return {
    facetId: facet.id,
    name: facet.name,
    multiple: facet.multiple,
    papers: pairs.length,
    same: pairs.length - differences.length,
    kappa,
    pooled,
    differences,
  };
}

export async function classificationAgreement(
  studyId: string,
  first: string,
  second: string,
): Promise<FacetAgreement[]> {
  const scheme = await loadScheme(studyId);
  return Promise.all(
    scheme.filter(comparable).map(async (facet) => {
      const [a, b] = await Promise.all([
        answersOf(studyId, first, facet.id),
        answersOf(studyId, second, facet.id),
      ]);
      return compareFacet({ ...facet, multiple: takesSeveral(facet) }, a, b);
    }),
  );
}
