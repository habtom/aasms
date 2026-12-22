import type { CrossTabResult, DimensionConfig, Filter } from "@/types/analysis";
import {
  filterMap,
  labelsOf,
  loadStudyMap,
  percent,
  valuesOf,
  type StudyMap,
} from "./dimension-utils";

/** How many papers have each pair of values of two dimensions. */
export function crossTab(
  map: StudyMap,
  rowDimension: DimensionConfig,
  colDimension: DimensionConfig,
): CrossTabResult {
  const rowLabels = labelsOf(map, rowDimension);
  const colLabels = labelsOf(map, colDimension);
  const ids = () => new Set<string>();
  const cells = new Map(
    rowLabels.flatMap((r) => colLabels.map((c) => [`${r.id}\u0000${c.id}`, ids()] as const)),
  );
  const rows = new Map(rowLabels.map((r) => [r.id, ids()]));
  const cols = new Map(colLabels.map((c) => [c.id, ids()]));
  const both = ids();

  for (const paper of map.papers) {
    const inRows = valuesOf(paper, rowDimension).filter((value) => rows.has(value));
    const inCols = valuesOf(paper, colDimension).filter((value) => cols.has(value));
    if (inRows.length === 0 || inCols.length === 0) continue;
    both.add(paper.id);
    for (const row of inRows) {
      rows.get(row)!.add(paper.id);
      for (const col of inCols) cells.get(`${row}\u0000${col}`)!.add(paper.id);
    }
    for (const col of inCols) cols.get(col)!.add(paper.id);
  }

  return {
    rowDimension,
    colDimension,
    rowLabels,
    colLabels,
    cells: rowLabels.flatMap((row) =>
      colLabels.map((col) => {
        const papers = cells.get(`${row.id}\u0000${col.id}`)!;
        return {
          rowId: row.id,
          colId: col.id,
          count: papers.size,
          percentage: percent(papers.size, both.size),
          sourceIds: [...papers],
        };
      }),
    ),
    rowTotals: [...rows].map(([id, papers]) => ({ id, count: papers.size })),
    colTotals: [...cols].map(([id, papers]) => ({ id, count: papers.size })),
    grandTotal: both.size,
    without: map.papers.length - both.size,
  };
}

export async function getCrossTabData(
  studyId: string,
  rowDimension: DimensionConfig,
  colDimension: DimensionConfig,
  filters?: Filter[],
): Promise<CrossTabResult> {
  return crossTab(filterMap(await loadStudyMap(studyId), filters), rowDimension, colDimension);
}
