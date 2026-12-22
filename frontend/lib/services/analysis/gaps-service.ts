import type { CrossTabGap, GapAnalysis } from "@/types/analysis";
import { crossTab } from "./crosstab-service";
import { loadStudyMap, type StudyMap } from "./dimension-utils";
import { frequency } from "./frequency-service";
import { isResidualCategory } from "./residual-categories";

// A facet with more categories than this gives a table nobody can read
const MAX_CATEGORIES = 15;

/**
 * Where the map is thin: categories, and pairs of categories, with at most `threshold`
 * papers. Catch-all categories ("Other", "Not stated") are no research areas, so few
 * papers in them are no gap.
 */
export function gaps(map: StudyMap, threshold: number, facetIds?: string[]): GapAnalysis {
  const facets = map.facets.filter((f) => !facetIds?.length || facetIds.includes(f.id));
  const singleDimensionGaps = facets.map((facet) => {
    const items = frequency(map, { type: "facet", facetId: facet.id }).items.filter(
      (item) => !isResidualCategory(item.label),
    );
    return {
      facetId: facet.id,
      facetName: facet.name,
      gaps: items
        .filter((item) => item.count > 0 && item.count <= threshold)
        .map((item) => ({ categoryId: item.id, categoryName: item.label, count: item.count })),
      empty: items
        .filter((item) => item.count === 0)
        .map((item) => ({ categoryId: item.id, categoryName: item.label })),
    };
  });

  // Concepts in the papers' own words are no fixed set of categories to cross
  const crossed = facets.filter(
    (f) => !f.concepts && f.labels.length > 0 && f.labels.length <= MAX_CATEGORIES,
  );
  const crossTabGaps: CrossTabGap[] = [];
  crossed.forEach((row, i) => {
    for (const col of crossed.slice(i + 1)) {
      const table = crossTab(
        map,
        { type: "facet", facetId: row.id },
        { type: "facet", facetId: col.id },
      );
      const names = new Map([...row.labels, ...col.labels].map((l) => [l.id, l.label]));
      const cells = table.cells
        .filter(
          (cell) =>
            cell.count <= threshold &&
            !isResidualCategory(names.get(cell.rowId)) &&
            !isResidualCategory(names.get(cell.colId)),
        )
        .map((cell) => ({
          rowId: cell.rowId,
          colId: cell.colId,
          rowLabel: names.get(cell.rowId) ?? "",
          colLabel: names.get(cell.colId) ?? "",
          count: cell.count,
        }))
        .sort((a, b) => a.count - b.count);
      if (cells.length > 0) {
        crossTabGaps.push({
          rowFacetId: row.id,
          rowFacetName: row.name,
          colFacetId: col.id,
          colFacetName: col.name,
          gaps: cells,
        });
      }
    }
  });
  return { threshold, singleDimensionGaps, crossTabGaps };
}

export async function getGapAnalysis(
  studyId: string,
  threshold = 3,
  facetIds?: string[],
): Promise<GapAnalysis> {
  return gaps(await loadStudyMap(studyId), threshold, facetIds);
}
