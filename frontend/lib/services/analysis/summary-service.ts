import { prisma } from "@/lib/db";
import type { SummaryStats } from "@/types/analysis";
import { SourceCategory } from "@prisma/client";
import { EXCLUDED_WHERE, INCLUDED_WHERE } from "@/lib/source-groups";
import { loadStudyMap, percent } from "./dimension-utils";
import { getExclusionReasons } from "./exclusion-reasons";

/** The study in numbers: its papers, venues and years, and how far each facet reaches. */
export async function getSummaryStats(studyId: string): Promise<SummaryStats> {
  const included = { studyId, ...INCLUDED_WHERE };
  const [
    map,
    totalSources,
    excludedSources,
    classifiedSources,
    formalSources,
    greySources,
    importBatchAgg,
    otherSourcesIdentified,
    venues,
  ] = await Promise.all([
    loadStudyMap(studyId),
    prisma.source.count({ where: { studyId } }),
    prisma.source.count({ where: { studyId, ...EXCLUDED_WHERE } }),
    prisma.source.count({
      where: { AND: [included, { analysis: { facetResults: { some: {} } } }] },
    }),
    prisma.source.count({ where: { ...included, sourceCategory: SourceCategory.FORMAL } }),
    prisma.source.count({ where: { ...included, sourceCategory: SourceCategory.GREY } }),
    prisma.importBatch.aggregate({
      where: { studyId },
      _sum: { totalRecords: true, duplicates: true },
    }),
    // Sources added outside a database import (seeds, snowballing, manual entry)
    prisma.source.count({ where: { studyId, importBatchId: null } }),
    prisma.source.groupBy({
      by: ["venue"],
      where: { ...included, venue: { not: null } },
      _count: { venue: true },
      orderBy: { _count: { venue: "desc" } },
    }),
  ]);
  const includedSources = map.papers.length;
  const years = map.papers.flatMap((p) => (p.year === null ? [] : [p.year]));
  const facetCoverage = map.facets.map((facet) => {
    const classified = map.papers.filter((p) => p.values.has(facet.id)).length;
    return {
      facetId: facet.id,
      facetName: facet.name,
      classified,
      unclassified: includedSources - classified,
      coveragePercent: Math.round(percent(classified, includedSources)),
    };
  });

  // The diagram shows its counts without reasons rather than fail on them
  const exclusionReasons = await getExclusionReasons(studyId)
    .then((r) => r.reasons)
    .catch((error) => {
      console.error("[summary] exclusion reasons could not be read", error);
      return null;
    });

  const totalRecordsIdentified = importBatchAgg._sum.totalRecords ?? totalSources;
  const duplicatesRemoved = importBatchAgg._sum.duplicates ?? 0;

  return {
    totalSources,
    includedSources,
    excludedSources,
    classifiedSources,
    formalSources,
    greySources,
    yearRange: {
      min: years.length ? Math.min(...years) : null,
      max: years.length ? Math.max(...years) : null,
    },
    uniqueVenues: venues.length,
    topVenues: venues.slice(0, 10).map((v) => ({ name: v.venue!, count: v._count.venue })),
    facetCoverage,
    prismaFlow: {
      totalRecordsIdentified,
      duplicatesRemoved,
      otherSourcesIdentified,
      exclusionReasons,
    },
  };
}
