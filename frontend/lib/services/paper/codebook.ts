import { prisma } from "@/lib/db";
import { codeKey } from "@/lib/codes";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import { CITED, type Cited } from "./cited";

/** The words of a paper that show what a category means. */
export interface Example {
  words: string;
  /** The concept they were found for, on a facet that was coded from the papers */
  concept?: string;
  paper: Cited;
}

/**
 * One example for each category, for the codebook: words that place an included paper there
 * and that are really in its text. Answers that a person confirmed come first, then the
 * surest. A paper with several categories on a facet gives no example, because its quote may
 * stand for any of them; on a coded facet every concept has a quote of its own.
 */
export async function examplesOf(studyId: string): Promise<Map<string, Example>> {
  const paper = { select: CITED };
  const [answers, concepts, places] = await Promise.all([
    prisma.facetResult.findMany({
      where: {
        facet: { studyId, type: "CLOSED" },
        outcome: "ASSIGNED",
        quote: { not: null },
        quoteFound: true,
        analysis: { source: INCLUDED_WHERE },
      },
      select: {
        facetId: true,
        quote: true,
        isManual: true,
        checkedAt: true,
        confidence: true,
        analysis: {
          select: {
            source: paper,
            classifications: { select: { facetId: true, categoryId: true } },
          },
        },
      },
    }),
    prisma.facetKeyword.findMany({
      where: {
        facet: { studyId, type: "OPEN_CODED" },
        evidence: { not: null },
        quoteFound: true,
        analysis: { source: INCLUDED_WHERE },
      },
      select: {
        facetId: true,
        keyword: true,
        evidence: true,
        isManual: true,
        confidence: true,
        analysis: { select: { source: paper } },
      },
    }),
    prisma.facetKeywordMapping.findMany({
      where: { facet: { studyId }, status: "APPROVED", categoryId: { not: null } },
      select: { facetId: true, keyword: true, categoryId: true },
    }),
  ]);
  const categoryOf = new Map(
    places.map((p) => [`${p.facetId}|${codeKey(p.keyword)}`, p.categoryId!]),
  );
  const candidates = [
    ...answers.flatMap((a) => {
      const own = a.analysis.classifications.filter((c) => c.facetId === a.facetId);
      return own.length === 1 && own[0].categoryId
        ? [
            {
              categoryId: own[0].categoryId,
              byPerson: a.isManual || a.checkedAt !== null,
              confidence: a.confidence ?? 0,
              example: { words: a.quote!, paper: a.analysis.source },
            },
          ]
        : [];
    }),
    ...concepts.flatMap((c) => {
      const categoryId = categoryOf.get(`${c.facetId}|${codeKey(c.keyword)}`);
      return categoryId
        ? [
            {
              categoryId,
              byPerson: c.isManual,
              confidence: c.confidence ?? 0,
              example: { words: c.evidence!, concept: c.keyword, paper: c.analysis.source },
            },
          ]
        : [];
    }),
  ].sort(
    (a, b) =>
      Number(b.byPerson) - Number(a.byPerson) ||
      b.confidence - a.confidence ||
      a.example.paper.title.localeCompare(b.example.paper.title),
  );
  const chosen = new Map<string, Example>();
  for (const { categoryId, example } of candidates) {
    if (!chosen.has(categoryId)) chosen.set(categoryId, example);
  }
  return chosen;
}
