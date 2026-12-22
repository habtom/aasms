import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { ResultDetails, ToolAnswer } from "@/lib/classification";
import { codeKey } from "@/lib/codes";
import { publicationYear } from "@/lib/publication-year";
import { CONDITIONS, RESEARCH_TYPE, researchType, type Conditions } from "@/lib/research-type";
import { rebuildAssignments } from "./assignments";
import { ensureAnalysis } from "./persist";
import { paperGroup, STATE_SELECT } from "./plan";
import {
  facetVersion,
  isKeywordFacet,
  isMetadataFacet,
  isOutdated,
  loadScheme,
  takesSeveral,
  type SchemeFacet,
} from "./scheme";
import { ClassificationError } from "./types";

/** A facet as the pages show it next to a paper. */
export function facetView(facet: SchemeFacet) {
  return {
    id: facet.id,
    name: facet.name,
    description: facet.description,
    concepts: isKeywordFacet(facet),
    coded: facet.type === "OPEN_CODED",
    multiple: takesSeveral(facet),
    required: facet.required,
    standardKey: facet.standardKey,
    metadata: isMetadataFacet(facet),
    metadataField: facet.metadataField,
    categories: facet.categories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      standardKey: c.standardKey,
    })),
  };
}
export type FacetView = ReturnType<typeof facetView>;

/** One paper with what was found on every facet, and on which of its words that rests. */
export async function paperFacets(studyId: string, sourceId: string) {
  const [source, scheme] = await Promise.all([
    prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: {
        ...STATE_SELECT,
        abstract: true,
        authors: true,
        venue: true,
        publicationDate: true,
        doi: true,
        originalUrl: true,
        keywords: true,
        storagePath: true,
        analysis: {
          select: {
            id: true,
            facetResults: true,
            classifications: {
              select: { facetId: true, categoryId: true, value: true, isManualOverride: true },
            },
            facetKeywords: { orderBy: { createdAt: "asc" } },
          },
        },
      },
    }),
    loadScheme(studyId),
  ]);
  if (!source) return null;
  const mappings = await prisma.facetKeywordMapping.findMany({
    where: { facet: { studyId }, status: "APPROVED", categoryId: { not: null } },
    select: { facetId: true, keyword: true, categoryId: true },
  });
  const categoryOf = new Map(
    mappings.map((m) => [`${m.facetId}|${codeKey(m.keyword)}`, m.categoryId]),
  );
  const analysis = source.analysis;

  return {
    paper: {
      id: source.id,
      title: source.title,
      abstract: source.abstract,
      authors: source.authors,
      venue: source.venue,
      year: publicationYear(source.publicationDate),
      doi: source.doi,
      url: source.originalUrl,
      keywords: source.keywords,
      hasPdf: source.hasPdf && Boolean(source.storagePath),
      status: source.status,
      group: paperGroup(source),
    },
    facets: scheme.map((facet) => {
      const result = analysis?.facetResults.find((r) => r.facetId === facet.id) ?? null;
      const rows = (analysis?.classifications ?? []).filter((c) => c.facetId === facet.id);
      const details = (result?.details ?? {}) as ResultDetails;
      return {
        facet: facetView(facet),
        result: result && {
          outcome: result.outcome,
          quote: result.quote,
          quoteFound: result.quoteFound,
          reasoning: result.reasoning,
          suggestion: result.suggestion,
          confidence: result.confidence,
          basis: result.basis,
          review: result.review,
          models: result.models,
          isManual: result.isManual,
          checkedBy: result.checkedBy,
          checkedAt: result.checkedAt?.toISOString() ?? null,
          note: result.note,
          details,
          outdated: isOutdated(result, facetVersion(facet)),
        },
        categoryIds: [...new Set(rows.flatMap((r) => (r.categoryId ? [r.categoryId] : [])))],
        concepts: (analysis?.facetKeywords ?? [])
          .filter((k) => k.facetId === facet.id)
          .map((k) => ({
            id: k.id,
            keyword: k.keyword,
            quote: k.evidence,
            quoteFound: k.quoteFound,
            models: k.models,
            isManual: k.isManual,
            categoryId: categoryOf.get(`${facet.id}|${codeKey(k.keyword)}`) ?? null,
          })),
      };
    }),
  };
}
export type PaperFacets = NonNullable<Awaited<ReturnType<typeof paperFacets>>>;
export type PaperFacet = PaperFacets["facets"][number];

const note = z.string().max(2000).nullable().optional();
export const facetChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm"), note }),
  z.object({
    action: z.literal("set"),
    outcome: z.enum(["ASSIGNED", "NONE_FITS", "NOT_APPLICABLE", "UNCLEAR"]),
    categoryIds: z.array(z.string()).max(100).optional(),
    /** Research type: the answers to its conditions, from which the type follows */
    conditions: z.record(z.boolean().nullable()).optional(),
    /** Open facets: the concepts the paper is about, in full; those left out are removed */
    concepts: z
      .array(
        z.object({
          id: z.string().optional(),
          keyword: z.string().trim().min(1).max(200),
          quote: z.string().trim().max(2000).nullable().optional(),
        }),
      )
      .max(200)
      .optional(),
    note,
  }),
  z.object({ action: z.literal("release") }),
]);
export type FacetChange = z.infer<typeof facetChangeSchema>;

/** The outcome and categories a person's answer comes to, after the rules of the facet. */
export function personAnswer(
  facet: Pick<SchemeFacet, "type" | "multiple" | "standardKey" | "categories" | "name">,
  answer: {
    outcome: "ASSIGNED" | "NONE_FITS" | "NOT_APPLICABLE" | "UNCLEAR";
    categoryIds?: string[];
    conditions?: Record<string, boolean | null>;
  },
): { outcome: typeof answer.outcome; categoryIds: string[]; conditions: Conditions | null } {
  if (answer.conditions && facet.standardKey === RESEARCH_TYPE) {
    const known = Object.fromEntries(
      CONDITIONS.map((c) => [c.key, answer.conditions![c.key] ?? null]),
    ) as Conditions;
    const { type, possible } = researchType(known);
    const category = facet.categories.find((c) => type !== null && c.standardKey === type);
    if (type && !category) {
      throw new ClassificationError(
        `The facet "${facet.name}" has no category for "${type}" any more.`,
      );
    }
    return {
      outcome: category ? "ASSIGNED" : possible.length > 0 ? "UNCLEAR" : "NONE_FITS",
      categoryIds: category ? [category.id] : [],
      conditions: known,
    };
  }
  const ids = [...new Set(answer.categoryIds ?? [])];
  if (answer.outcome !== "ASSIGNED") {
    return { outcome: answer.outcome, categoryIds: [], conditions: null };
  }
  if (ids.length === 0) throw new ClassificationError("Choose a category.");
  if (!takesSeveral(facet) && ids.length > 1) {
    throw new ClassificationError(`"${facet.name}" takes one category per paper.`);
  }
  if (ids.some((id) => !facet.categories.some((c) => c.id === id))) {
    throw new ClassificationError("One of these categories does not exist any more.", 409);
  }
  return { outcome: "ASSIGNED", categoryIds: ids, conditions: null };
}

/**
 * A person's word on where a paper stands on a facet: the tool was right, or it is this
 * instead. Neither is touched by later runs. "release" gives the facet back to the tool,
 * with what it had said.
 */
export async function changeFacet(
  studyId: string,
  sourceId: string,
  facetId: string,
  change: FacetChange,
  by: string | null,
): Promise<void> {
  const [source, scheme] = await Promise.all([
    prisma.source.findFirst({ where: { id: sourceId, studyId }, select: { id: true } }),
    loadScheme(studyId),
  ]);
  const facet = scheme.find((f) => f.id === facetId);
  if (!source || !facet) throw new ClassificationError("Paper or facet not found", 404);

  await prisma.$transaction(async (tx) => {
    const analysisId = await ensureAnalysis(tx, sourceId);
    const key = { analysisId_facetId: { analysisId, facetId } };
    const now = await tx.facetResult.findUnique({ where: key });

    if (change.action === "confirm") {
      if (!now || now.outcome === "FAILED") {
        throw new ClassificationError("There is no answer to confirm yet.", 409);
      }
      await tx.facetResult.update({
        where: key,
        data: { checkedAt: new Date(), checkedBy: by, note: change.note?.trim() || null },
      });
      await tx.classification.updateMany({
        where: { analysisId, facetId },
        data: { needsReview: false },
      });
      return;
    }
    if (change.action === "release") {
      if (now) await release(tx, facet, analysisId, now);
      return;
    }

    const rows = await tx.classification.findMany({
      where: { analysisId, facetId },
      select: { categoryId: true },
    });
    const details = (now?.details ?? {}) as ResultDetails;
    // What the tool had said stays on record, to tell how often people changed it
    const tool: ToolAnswer | undefined =
      now && !now.isManual && now.outcome !== "FAILED"
        ? {
            outcome: now.outcome,
            categoryIds: rows.flatMap((r) => (r.categoryId ? [r.categoryId] : [])),
            quote: now.quote,
            quoteFound: now.quoteFound,
            reasoning: now.reasoning,
            suggestion: now.suggestion,
            confidence: now.confidence,
            review: now.review,
          }
        : details.tool;
    const save = async (
      outcome: "ASSIGNED" | "NONE_FITS" | "NOT_APPLICABLE" | "UNCLEAR",
      more: ResultDetails,
    ) => {
      const data = {
        outcome,
        quote: null,
        quoteFound: null,
        reasoning: null,
        suggestion: null,
        confidence: null,
        review: null,
        isManual: true,
        checkedAt: new Date(),
        checkedBy: by,
        note: change.note?.trim() || null,
        facetVersion: facetVersion(facet),
        details: JSON.parse(
          JSON.stringify({ ...details, ...more, tool }),
        ) as Prisma.InputJsonObject,
      };
      await tx.facetResult.upsert({
        where: key,
        create: { analysisId, facetId, ...data },
        update: data,
      });
    };

    if (isKeywordFacet(facet)) {
      await replaceConcepts(tx, analysisId, facetId, change.concepts ?? []);
      await save(
        change.concepts?.length
          ? "ASSIGNED"
          : change.outcome === "ASSIGNED"
            ? "NOT_APPLICABLE"
            : change.outcome,
        {},
      );
      await rebuildAssignments(tx, facet, [analysisId]);
      return;
    }

    const answer = personAnswer(facet, change);
    await tx.classification.deleteMany({ where: { analysisId, facetId } });
    if (answer.categoryIds.length > 0) {
      await tx.classification.createMany({
        data: answer.categoryIds.map((categoryId) => ({
          analysisId,
          facetId,
          categoryId,
          confidence: 1,
          isManualOverride: true,
        })),
      });
    }
    await save(answer.outcome, { personConditions: answer.conditions ?? undefined });
  });
}

/** Makes the paper's concepts on a facet those of the list; new and renamed ones are a person's. */
async function replaceConcepts(
  tx: Prisma.TransactionClient,
  analysisId: string,
  facetId: string,
  concepts: { id?: string; keyword: string; quote?: string | null }[],
) {
  const before = await tx.facetKeyword.findMany({ where: { analysisId, facetId } });
  const byId = new Map(before.map((k) => [k.id, k]));
  const keep = new Set(concepts.flatMap((c) => (c.id && byId.has(c.id) ? [c.id] : [])));
  await tx.facetKeyword.deleteMany({
    where: { analysisId, facetId, id: { notIn: [...keep] } },
  });
  const seen = new Set<string>();
  for (const concept of concepts) {
    const key = codeKey(concept.keyword);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const old = concept.id ? byId.get(concept.id) : undefined;
    const quote = concept.quote?.trim() || null;
    if (!old) {
      await tx.facetKeyword.create({
        data: {
          analysisId,
          facetId,
          keyword: concept.keyword,
          evidence: quote,
          isManual: true,
        },
      });
    } else if (old.keyword !== concept.keyword || old.evidence !== quote) {
      await tx.facetKeyword.update({
        where: { id: old.id },
        data: {
          keyword: concept.keyword,
          evidence: quote,
          isManual: true,
          ...(old.evidence !== quote ? { quoteFound: null } : {}),
        },
      });
    }
  }
}

/** Back to the tool's own answer, where it gave one; otherwise to no answer at all. */
async function release(
  tx: Prisma.TransactionClient,
  facet: SchemeFacet,
  analysisId: string,
  now: { id: string; isManual: boolean; details: Prisma.JsonValue },
) {
  const details = (now.details ?? {}) as ResultDetails;
  const open = { checkedAt: null, checkedBy: null, note: null };
  if (!now.isManual) {
    await tx.facetResult.update({ where: { id: now.id }, data: open });
    return;
  }
  if (isKeywordFacet(facet)) {
    // The concepts a person removed are gone; the next run finds them again
    await tx.facetKeyword.deleteMany({ where: { analysisId, facetId: facet.id } });
    await tx.facetResult.delete({ where: { id: now.id } });
    await rebuildAssignments(tx, facet, [analysisId]);
    return;
  }
  await tx.classification.deleteMany({ where: { analysisId, facetId: facet.id } });
  if (!details.tool) {
    await tx.facetResult.delete({ where: { id: now.id } });
    return;
  }
  const { tool, answers, conditions } = details;
  const categoryIds = tool.categoryIds.filter((id) => facet.categories.some((c) => c.id === id));
  await tx.classification.createMany({
    data: categoryIds.map((categoryId) => ({
      analysisId,
      facetId: facet.id,
      categoryId,
      confidence: tool.confidence ?? 0,
      reasoning: tool.reasoning,
      needsReview: tool.review !== null,
    })),
  });
  await tx.facetResult.update({
    where: { id: now.id },
    data: {
      ...open,
      isManual: false,
      outcome: tool.outcome,
      quote: tool.quote,
      quoteFound: tool.quoteFound,
      reasoning: tool.reasoning,
      suggestion: tool.suggestion,
      confidence: tool.confidence,
      review: tool.review,
      details: JSON.parse(JSON.stringify({ answers, conditions })) as Prisma.InputJsonObject,
    },
  });
}
