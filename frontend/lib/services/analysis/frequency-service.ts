import type { DimensionConfig, Filter, FrequencyItem, FrequencyResult } from "@/types/analysis";
import {
  filterMap,
  labelsOf,
  loadStudyMap,
  percent,
  valuesOf,
  type StudyMap,
} from "./dimension-utils";

/** How many papers have each value of a dimension. */
export function frequency(map: StudyMap, dimension: DimensionConfig): FrequencyResult {
  const papersOf = new Map<string, string[]>(labelsOf(map, dimension).map((l) => [l.id, []]));
  let total = 0;
  for (const paper of map.papers) {
    const values = valuesOf(paper, dimension).filter((value) => papersOf.has(value));
    if (values.length > 0) total++;
    for (const value of values) papersOf.get(value)!.push(paper.id);
  }
  const items: FrequencyItem[] = labelsOf(map, dimension).map(({ id, label }) => {
    const sourceIds = papersOf.get(id)!;
    return {
      id,
      label,
      count: sourceIds.length,
      percentage: percent(sourceIds.length, total),
      sourceIds,
    };
  });
  // Years keep their order; everything else goes by size
  if (dimension.type !== "publication-year") items.sort((a, b) => b.count - a.count);

  const assignments = items.reduce((sum, item) => sum + item.count, 0);
  return {
    dimension,
    total,
    without: map.papers.length - total,
    items,
    ...(dimension.type === "facet" && {
      multiClassification: {
        isMultiClass: assignments > total,
        totalClassifications: assignments,
        avgCategoriesPerSource: total > 0 ? Math.round((assignments / total) * 10) / 10 : 0,
      },
    }),
  };
}

const MAX_SLICES = 10;

/** Papers by their combination of categories, each paper in exactly one: for pie charts. */
export function combinations(map: StudyMap, facetId: string): FrequencyResult {
  const dimension: DimensionConfig = { type: "facet", facetId };
  const labels = new Map(labelsOf(map, dimension).map((l) => [l.id, l.label]));
  const groups = new Map<string, string[]>();
  for (const paper of map.papers) {
    const names = valuesOf(paper, dimension)
      .flatMap((value) => labels.get(value) ?? [])
      .sort((a, b) => a.localeCompare(b));
    if (names.length === 0) continue;
    const key = names.length === 1 ? `${names[0]} only` : names.join(" + ");
    groups.set(key, [...(groups.get(key) ?? []), paper.id]);
  }
  const total = [...groups.values()].reduce((sum, ids) => sum + ids.length, 0);
  const item = (id: string, label: string, sourceIds: string[]): FrequencyItem => ({
    id,
    label,
    count: sourceIds.length,
    percentage: percent(sourceIds.length, total),
    sourceIds,
  });
  const items = [...groups]
    .map(([label, ids]) => item(label, label, ids))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const rest = items.length > MAX_SLICES ? items.splice(MAX_SLICES - 1) : [];
  if (rest.length > 0) {
    items.push(
      item(
        "Other combinations",
        `Other (${rest.length} combinations)`,
        rest.flatMap((r) => r.sourceIds),
      ),
    );
  }
  return { dimension, total, without: map.papers.length - total, items };
}

export async function getFrequencyData(
  studyId: string,
  dimension: DimensionConfig,
  filters?: Filter[],
): Promise<FrequencyResult> {
  return frequency(filterMap(await loadStudyMap(studyId), filters), dimension);
}

export async function getExclusiveCombinationData(
  studyId: string,
  facetId: string,
  filters?: Filter[],
): Promise<FrequencyResult> {
  return combinations(filterMap(await loadStudyMap(studyId), filters), facetId);
}
