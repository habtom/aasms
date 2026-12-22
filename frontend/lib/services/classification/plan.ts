import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { needsCheck } from "@/lib/classification";
import { isExcluded, isIncluded, needsReview, statusWords } from "@/lib/source-groups";
import { facetVersion, isAnswerable, isOutdated, loadScheme, type SchemeFacet } from "./scheme";
import { ClassificationError } from "./types";

/**
 * Which papers a classification takes, and which facets it asks about on each. Only what
 * is missing is asked by default, so that a new facet or a stopped run costs no more than
 * it has to.
 */

export interface ClassificationScope {
  /** "included": the study's papers; "kept" also those that passed title and abstract */
  papers: "included" | "kept";
  /** What to ask: facets without a result, also those answered with an earlier wording, or all */
  redo: "missing" | "outdated" | "all";
  facetIds?: string[];
  sourceIds?: string[];
}

export const STATE_SELECT = {
  id: true,
  title: true,
  status: true,
  finalDecision: true,
  needsPdf: true,
  hasPdf: true,
  screeningVerdict: true,
  analysis: {
    select: {
      facetResults: {
        select: {
          facetId: true,
          outcome: true,
          review: true,
          facetVersion: true,
          isManual: true,
          checkedAt: true,
        },
      },
    },
  },
} satisfies Prisma.SourceSelect;
export type PaperState = Prisma.SourceGetPayload<{ select: typeof STATE_SELECT }>;

/** Whether a paper belongs to the study, or has only passed title and abstract; null: neither. */
export function paperGroup(paper: PaperState): "included" | "kept" | null {
  if (isExcluded(paper) || needsReview(paper)) return null;
  if (isIncluded(paper)) return "included";
  return statusWords(paper) === "Kept" ? "kept" : null;
}

/** How a paper stands on a facet, as far as another run is concerned. */
export function facetState(
  paper: PaperState,
  facet: SchemeFacet,
  version: string,
): "missing" | "outdated" | "settled" | "done" {
  const result = paper.analysis?.facetResults.find((r) => r.facetId === facet.id);
  if (!result || result.outcome === "FAILED") return "missing";
  if (result.isManual || result.checkedAt) return "settled";
  return isOutdated(result, version) ? "outdated" : "done";
}

export interface PlannedPaper {
  sourceId: string;
  facets: SchemeFacet[];
}

/** The work a scope makes: each paper with the facets to ask about, none left out silently. */
export async function planClassification(
  studyId: string,
  scope: ClassificationScope,
): Promise<{ papers: PlannedPaper[]; facets: SchemeFacet[] }> {
  const scheme = await loadScheme(studyId);
  if (scheme.length === 0) {
    throw new ClassificationError("The study has no facets yet. Add them under Parameters.");
  }
  const facets = scheme.filter(
    (f) => isAnswerable(f) && (!scope.facetIds?.length || scope.facetIds.includes(f.id)),
  );
  if (facets.length === 0) {
    throw new ClassificationError("None of these facets has categories to choose from yet.");
  }
  const versions = new Map(facets.map((f) => [f.id, facetVersion(f)]));

  const sources = await prisma.source.findMany({
    where: { studyId, ...(scope.sourceIds ? { id: { in: scope.sourceIds } } : {}) },
    select: STATE_SELECT,
    orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
  });
  const papers: PlannedPaper[] = [];
  for (const source of sources) {
    const group = paperGroup(source);
    if (!group || (scope.papers === "included" && group === "kept")) continue;
    const asked = facets.filter((facet) => {
      const state = facetState(source, facet, versions.get(facet.id)!);
      if (state === "missing") return true;
      if (state === "outdated") return scope.redo !== "missing";
      return state === "done" && scope.redo === "all";
    });
    if (asked.length > 0) papers.push({ sourceId: source.id, facets: asked });
  }
  return { papers, facets };
}

/** Counts for the classification page: papers by group and state, and each facet's results. */
export function classificationCounts(papers: PaperState[], scheme: SchemeFacet[]) {
  const facets = scheme.filter(isAnswerable);
  const versions = new Map(facets.map((f) => [f.id, facetVersion(f)]));
  const empty = () => ({ papers: 0, classified: 0, missing: 0, outdated: 0 });
  const groups = { included: empty(), kept: empty() };
  const byFacet = new Map(
    scheme.map((f) => [f.id, { done: 0, missing: 0, outdated: 0, toCheck: 0, settled: 0 }]),
  );
  let toCheck = 0;
  const papersToCheck = new Set<string>();

  for (const paper of papers) {
    const group = paperGroup(paper);
    if (!group) continue;
    const counts = groups[group];
    counts.papers++;
    const states = facets.map((facet) => {
      const state = facetState(paper, facet, versions.get(facet.id)!);
      const sums = byFacet.get(facet.id)!;
      const result = paper.analysis?.facetResults.find((r) => r.facetId === facet.id);
      if (state === "missing") sums.missing++;
      else sums.done++;
      if (state === "outdated") sums.outdated++;
      if (state === "settled") sums.settled++;
      if (result && needsCheck(result)) {
        sums.toCheck++;
        toCheck++;
        papersToCheck.add(paper.id);
      }
      return state;
    });
    if (states.some((s) => s !== "missing")) counts.classified++;
    if (states.includes("missing")) counts.missing++;
    if (states.includes("outdated")) counts.outdated++;
  }
  return { groups, byFacet, toCheck, papersToCheck: papersToCheck.size };
}
