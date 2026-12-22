import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { codeKey } from "@/lib/codes";
import { rebuildAssignments } from "./assignments";
import { facetVersion, isKeywordFacet, type SchemeFacet } from "./scheme";
import type { ServiceResult } from "./types";

/** What people have settled on a paper: no run changes it. */
export const settledByPerson = { OR: [{ isManual: true }, { checkedAt: { not: null } }] };

/** The paper's analysis record, which a paper that was never screened does not have yet. */
export async function ensureAnalysis(
  tx: Prisma.TransactionClient,
  sourceId: string,
): Promise<string> {
  const analysis = await tx.sourceAnalysis.upsert({
    where: { sourceId },
    update: {},
    create: {
      sourceId,
      extractedText: "",
      inclusionRecommendation: false,
      inclusionReasoning: "",
      exclusionReasoning: "",
      confidenceScore: 0,
      inclusionCriteria: [],
      exclusionCriteria: [],
    },
    select: { id: true },
  });
  return analysis.id;
}

/**
 * Stores what a run found on a paper, facet by facet, in one transaction. A facet that a
 * person has set or confirmed is left as it is, and so are concepts that people added.
 * Returns how many of the stored results wait for a person.
 */
export async function saveResults(input: {
  sourceId: string;
  facets: SchemeFacet[];
  results: ServiceResult[];
  runId: string | null;
}): Promise<{ stored: number; toCheck: number; kept: number }> {
  const facetById = new Map(input.facets.map((f) => [f.id, f]));
  return prisma.$transaction(async (tx) => {
    const analysisId = await ensureAnalysis(tx, input.sourceId);
    const settled = new Set(
      (
        await tx.facetResult.findMany({
          where: { analysisId, facetId: { in: [...facetById.keys()] }, ...settledByPerson },
          select: { facetId: true },
        })
      ).map((r) => r.facetId),
    );

    let toCheck = 0;
    let stored = 0;
    for (const result of input.results) {
      const facet = facetById.get(result.facetId);
      if (!facet || settled.has(facet.id)) continue;
      const failed = result.outcome === "FAILED";
      if (failed) {
        // A model that is down says nothing about the paper: an earlier answer stands
        const earlier = await tx.facetResult.findUnique({
          where: { analysisId_facetId: { analysisId, facetId: facet.id } },
          select: { outcome: true },
        });
        if (earlier && earlier.outcome !== "FAILED") continue;
      }
      stored++;
      if (result.review) toCheck++;

      const data = {
        outcome: result.outcome,
        quote: result.quote || null,
        quoteFound: result.quoteFound,
        reasoning: result.reasoning || null,
        suggestion: result.suggestion || null,
        confidence: result.confidence,
        basis: result.basis,
        review: result.review,
        models: result.models,
        details: JSON.parse(
          JSON.stringify({ answers: result.answers, conditions: result.conditions }),
        ) as Prisma.InputJsonObject,
        facetVersion: facetVersion(facet),
        runId: input.runId,
        note: null,
      };
      await tx.facetResult.upsert({
        where: { analysisId_facetId: { analysisId, facetId: facet.id } },
        create: { analysisId, facetId: facet.id, ...data },
        update: data,
      });

      if (isKeywordFacet(facet)) {
        await saveConcepts(tx, analysisId, facet, result);
        await rebuildAssignments(tx, facet, [analysisId]);
        continue;
      }
      await tx.classification.deleteMany({ where: { analysisId, facetId: facet.id } });
      if (result.categoryIds.length > 0) {
        await tx.classification.createMany({
          data: result.categoryIds.map((categoryId) => ({
            analysisId,
            facetId: facet.id,
            categoryId,
            confidence: result.confidence,
            reasoning: result.reasoning || null,
            needsReview: result.review !== null,
          })),
        });
      }
    }
    return { stored, toCheck, kept: settled.size };
  });
}

/** Replaces the concepts the models found; those that people added stay. */
async function saveConcepts(
  tx: Prisma.TransactionClient,
  analysisId: string,
  facet: SchemeFacet,
  result: ServiceResult,
) {
  await tx.facetKeyword.deleteMany({ where: { analysisId, facetId: facet.id, isManual: false } });
  const added = await tx.facetKeyword.findMany({
    where: { analysisId, facetId: facet.id },
    select: { keyword: true },
  });
  const seen = new Set(added.map((k) => codeKey(k.keyword)));
  const concepts = result.keywords.filter((k) => {
    const key = codeKey(k.keyword);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (concepts.length > 0) {
    await tx.facetKeyword.createMany({
      data: concepts.map((k) => ({
        analysisId,
        facetId: facet.id,
        keyword: k.keyword,
        evidence: k.quote || null,
        quoteFound: k.quoteFound,
        confidence: result.confidence,
        models: k.models,
      })),
    });
  }
}
