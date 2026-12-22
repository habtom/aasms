"use client";

import { useRef } from "react";
import { StudySummaryStats } from "@/components/shared/study-summary-stats";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useSummary } from "@/hooks/use-analysis-page";
import { saveFile } from "@/lib/client";
import type { MapFacetInfo } from "@/lib/map-dimensions";
import { PrismaFlowDiagram } from "../charts";
import { ExportMenu } from "../shared";

/** The study in numbers: how its papers came in, where they appeared, how far it is. */
export function OverviewTab({
  studyId,
  facets,
  onFacetClick,
}: {
  studyId: string;
  facets: MapFacetInfo[];
  onFacetClick: (facet: MapFacetInfo) => void;
}) {
  const { data: stats, isLoading, error } = useSummary(studyId);
  const figure = useRef<HTMLDivElement>(null);
  if (error && !stats) return <p className="text-sm text-red-700">{error.message}</p>;
  return (
    <div className="space-y-6">
      <StudySummaryStats
        isLoading={isLoading}
        variant="full"
        stats={
          stats && {
            total: stats.totalSources,
            included: stats.includedSources,
            excluded: stats.excludedSources,
            pending: stats.totalSources - stats.includedSources - stats.excludedSources,
            yearRange: stats.yearRange,
            uniqueVenues: stats.uniqueVenues,
          }
        }
      />

      {stats && stats.totalSources > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">PRISMA Flow Diagram</CardTitle>
                <CardDescription className="max-w-2xl">
                  Where the papers came from and where they left the study. Every paper stands at
                  one step, so the numbers add up from top to bottom.
                </CardDescription>
              </div>
              <ExportMenu
                name="flow-diagram"
                figure={figure}
                table={(format) =>
                  saveFile(`/api/studies/${studyId}/paper-tables?table=flow&format=${format}`)
                }
              />
            </div>
          </CardHeader>
          <CardContent>
            <div ref={figure}>
              <PrismaFlowDiagram flow={stats.flow} />
            </div>
          </CardContent>
        </Card>
      )}

      {stats && stats.facetCoverage.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">How far the classification is</CardTitle>
            <CardDescription>
              Included papers with a value on each facet. Click a facet to see how they spread; one
              that is still open is coded first.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {stats.facetCoverage.map((coverage) => {
              const facet = facets.find((f) => f.id === coverage.facetId);
              return (
                <button
                  key={coverage.facetId}
                  type="button"
                  className="block w-full text-left"
                  onClick={() => facet && onFacetClick(facet)}
                >
                  <span className="flex justify-between gap-3 text-sm">
                    <span className="underline-offset-2 hover:underline">
                      {coverage.facetName}
                      {facet?.type === "OPEN" && (
                        <span className="text-muted-foreground"> (concepts, not coded yet)</span>
                      )}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {coverage.classified} of {coverage.classified + coverage.unclassified}
                    </span>
                  </span>
                  <span className="mt-1 block h-2 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full bg-primary"
                      style={{ width: `${coverage.coveragePercent}%` }}
                    />
                  </span>
                </button>
              );
            })}
          </CardContent>
        </Card>
      )}

      {stats && stats.topVenues.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Venues with the most papers</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
              {stats.topVenues.map((venue) => (
                <li key={venue.name} className="flex justify-between gap-3">
                  <span>{venue.name}</span>
                  <span className="tabular-nums text-muted-foreground">{venue.count}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
