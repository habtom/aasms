import type { Prisma } from "@prisma/client";
import { codeKey } from "@/lib/codes";

type Tx = Prisma.TransactionClient;

/**
 * Works out where papers stand on an open facet from the concepts found in them: under
 * the categories that people placed those concepts in, or, before any coding, under the
 * concepts themselves. Called after every change of the concepts or of their coding.
 */
export async function rebuildAssignments(
  tx: Tx,
  facet: { id: string; type: string },
  analysisIds?: string[],
): Promise<void> {
  const scope = {
    facetId: facet.id,
    ...(analysisIds ? { analysisId: { in: analysisIds } } : {}),
  };
  const coded = facet.type === "OPEN_CODED";
  const [concepts, mappings, byHand] = await Promise.all([
    tx.facetKeyword.findMany({
      where: scope,
      orderBy: { createdAt: "asc" },
      select: { analysisId: true, keyword: true, confidence: true },
    }),
    coded
      ? tx.facetKeywordMapping.findMany({
          where: { facetId: facet.id, status: "APPROVED", categoryId: { not: null } },
          select: { keyword: true, categoryId: true },
        })
      : [],
    // Categories that people gave papers directly, in versions before this one
    tx.classification.findMany({
      where: { ...scope, isManualOverride: true },
      select: { analysisId: true, categoryId: true },
    }),
  ]);
  const categoryOf = new Map(mappings.map((m) => [codeKey(m.keyword), m.categoryId!]));
  const kept = new Set(byHand.map((c) => `${c.analysisId}|${c.categoryId}`));

  // One row per paper and category (or concept), with the concepts that lead there
  const rows = new Map<
    string,
    {
      analysisId: string;
      categoryId: string | null;
      value: string | null;
      from: string[];
      confidence: number;
    }
  >();
  for (const c of concepts) {
    const key = codeKey(c.keyword);
    const categoryId = coded ? (categoryOf.get(key) ?? null) : null;
    if (coded && !categoryId) continue;
    const id = `${c.analysisId}|${categoryId ?? key}`;
    if (kept.has(id)) continue;
    const row = rows.get(id);
    if (row) {
      row.from.push(c.keyword);
      row.confidence = Math.max(row.confidence, c.confidence ?? 1);
    } else {
      rows.set(id, {
        analysisId: c.analysisId,
        categoryId,
        value: categoryId ? null : c.keyword,
        from: [c.keyword],
        confidence: c.confidence ?? 1,
      });
    }
  }

  await tx.classification.deleteMany({ where: { ...scope, isManualOverride: false } });
  if (rows.size > 0) {
    await tx.classification.createMany({
      data: [...rows.values()].map((row) => ({
        analysisId: row.analysisId,
        facetId: facet.id,
        categoryId: row.categoryId,
        value: row.value,
        rawValue: row.from.join("; "),
        confidence: row.confidence,
        reasoning: row.categoryId ? `From: ${row.from.join(", ")}` : null,
        autoAssigned: Boolean(row.categoryId),
      })),
    });
  }
}
