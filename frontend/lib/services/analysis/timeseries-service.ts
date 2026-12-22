import { prisma } from "@/lib/db";
import type { DimensionConfig, Filter, TimeSeriesResult } from "@/types/analysis";
import { filterMap, labelsOf, loadStudyMap, valuesOf, type StudyMap } from "./dimension-utils";

/** Papers per year, in all or per value of a dimension; years without a paper count zero. */
export function timeSeries(map: StudyMap, groupBy?: DimensionConfig): TimeSeriesResult {
  const years = labelsOf(map, { type: "publication-year" }).map((l) => Number(l.id));
  const dated = map.papers.filter((p) => p.year !== null);
  const perYear = (papers: typeof dated) =>
    years.map((year) => papers.filter((p) => p.year === year).length);

  if (!groupBy) {
    return {
      years,
      series: years.length ? [{ id: "total", label: "Total", data: perYear(dated) }] : [],
      total: dated.length,
      without: map.papers.length - dated.length,
    };
  }
  const labels = labelsOf(map, groupBy);
  const known = new Set(labels.map((l) => l.id));
  const shown = dated.filter((p) => valuesOf(p, groupBy).some((value) => known.has(value)));
  const size = (data: number[]) => data.reduce((sum, n) => sum + n, 0);
  return {
    years,
    series: labels
      .map(({ id, label }) => ({
        id,
        label,
        data: perYear(shown.filter((p) => valuesOf(p, groupBy).includes(id))),
      }))
      .filter((series) => size(series.data) > 0)
      .sort((a, b) => size(b.data) - size(a.data)),
    total: shown.length,
    without: map.papers.length - shown.length,
  };
}

/** The year the last papers came in, when it is the last one shown and was not over then. */
export function partialYear(years: number[], lastAdded: Date | null) {
  if (!lastAdded || years.length === 0) return null;
  const year = lastAdded.getUTCFullYear();
  return years.at(-1) === year ? { year, addedOn: lastAdded.toISOString().slice(0, 10) } : null;
}

export async function getTimeSeriesData(
  studyId: string,
  groupBy?: DimensionConfig,
  filters?: Filter[],
): Promise<TimeSeriesResult> {
  const [map, last] = await Promise.all([
    loadStudyMap(studyId),
    prisma.source.aggregate({ where: { studyId }, _max: { uploadedAt: true } }),
  ]);
  const result = timeSeries(filterMap(map, filters), groupBy);
  return { ...result, partialYear: partialYear(result.years, last._max.uploadedAt) };
}
