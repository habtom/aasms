"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useGaps } from "@/hooks/use-analysis-page";
import type { MapFacetInfo } from "@/lib/map-dimensions";
import { cn } from "@/lib/utils";
import { Nothing } from "../shared/counted";
import { GapList } from "../tables";

/** Categories, and pairs of categories, with few papers or none. */
export function GapAnalysisTab({ studyId, facets }: { studyId: string; facets: MapFacetInfo[] }) {
  const usable = facets.filter((f) => f.type !== "OPEN" && f.categories.length > 0);
  const [threshold, setThreshold] = useState(3);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const shown = chosen ?? usable.map((f) => f.id);
  const { data, error } = useGaps(studyId, threshold, shown);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Gaps in the map</CardTitle>
        <CardDescription className="max-w-3xl">
          Categories with few papers or none can point to research that is missing. They can also
          mean that the search missed something or that a category does not suit the field, so check
          both before you call it a gap. &quot;Other&quot; and &quot;Not stated&quot; are left out.
        </CardDescription>
        <div className="flex flex-wrap items-end gap-4 pt-2">
          <div className="space-y-1">
            <Label htmlFor="gap-threshold" className="text-xs text-muted-foreground">
              Few means at most
            </Label>
            <Input
              id="gap-threshold"
              type="number"
              min={1}
              max={20}
              value={threshold}
              onChange={(e) =>
                setThreshold(Math.min(20, Math.max(1, Number.parseInt(e.target.value, 10) || 1)))
              }
              className="h-9 w-20"
            />
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Facets to look at">
            {usable.map((facet) => (
              <button
                key={facet.id}
                type="button"
                aria-pressed={shown.includes(facet.id)}
                onClick={() =>
                  setChosen(
                    shown.includes(facet.id)
                      ? shown.filter((id) => id !== facet.id)
                      : [...shown, facet.id],
                  )
                }
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs",
                  shown.includes(facet.id)
                    ? "border-primary bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {facet.name}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {error && !data ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : shown.length === 0 ? (
          <Nothing>
            {usable.length === 0
              ? "There is no facet with categories yet."
              : "Choose at least one facet."}
          </Nothing>
        ) : !data ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <GapList data={data} />
        )}
      </CardContent>
    </Card>
  );
}
