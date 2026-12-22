"use client";

import { useRef, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { saveTable, useCrossTab, useMapChoice } from "@/hooks/use-analysis-page";
import type { DimensionOption, MapFacetInfo } from "@/lib/map-dimensions";
import type { CrossTabResult, DimensionConfig } from "@/types/analysis";
import { Heatmap, MapPlot } from "../charts";
import type { MapCell } from "../charts/map-plot";
import { DimensionSelector, ExportMenu } from "../shared";
import { Counted, Nothing } from "../shared/counted";
import { CrossTabTable } from "../tables";
import type { OpenPapers } from "../drilldown/source-drilldown";

const POSITIONS = [
  { part: "left", label: "To the left", none: "Nothing" },
  { part: "rows", label: "In rows", none: undefined },
  { part: "right", label: "To the right", none: undefined },
] as const;

/** The systematic map: the topic crossed with one or two other facets. */
export function SystematicMapTab({
  studyId,
  facets,
  options,
  onOpen,
}: {
  studyId: string;
  facets: MapFacetInfo[];
  options: DimensionOption[];
  onOpen: OpenPapers;
}) {
  const usable = options.filter((o) => !o.concepts);
  const { choice, choose, rows, left, right } = useMapChoice(facets, usable);
  const [view, setView] = useState<"bubbles" | "heatmap">("bubbles");
  const figure = useRef<HTMLDivElement>(null);
  const ofLeft = useCrossTab(studyId, rows, left);
  const ofRight = useCrossTab(studyId, rows, right);
  const nameOf = (value: string) => usable.find((o) => o.value === value)?.label ?? "";
  const rowName = nameOf(choice.rows);
  const open = (cell: MapCell) => onOpen(`${cell.rowLabel} × ${cell.colLabel}`, cell.sourceIds);

  const sides = (
    [
      { dimension: left, name: nameOf(choice.left), query: ofLeft },
      { dimension: right, name: nameOf(choice.right), query: ofRight },
    ] as const
  ).filter((s): s is typeof s & { dimension: DimensionConfig } => s.dimension !== null);
  const loaded = sides.flatMap(({ query, ...s }) =>
    query.data ? [{ ...s, data: query.data as CrossTabResult }] : [],
  );
  const failed = sides.find((s) => s.query.error && !s.query.data)?.query.error;
  const same = new Set([choice.rows, choice.left, choice.right]).size < 3;
  const empty = loaded.length > 0 && loaded.every((s) => s.data.grandTotal === 0);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Systematic map</CardTitle>
            <CardDescription className="max-w-2xl">
              Which topics the papers cover, with what kind of contribution and research, after
              Petersen et al. (2008). The area of a bubble grows with its papers. Click one to see
              them.
            </CardDescription>
          </div>
          <ExportMenu name="systematic-map" figure={figure} />
        </div>
        <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
          {POSITIONS.map(({ part, label, none }) => (
            <div key={part} className="space-y-1">
              <Label className="text-xs text-muted-foreground">{label}</Label>
              <DimensionSelector
                value={choice[part]}
                onValueChange={(value) => choose({ [part]: value })}
                options={usable}
                none={none}
                label={label}
                className="w-full"
              />
            </div>
          ))}
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Drawn as</Label>
            <Select value={view} onValueChange={(v) => setView(v as "bubbles" | "heatmap")}>
              <SelectTrigger className="w-full" aria-label="Drawn as">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bubbles">Bubbles</SelectItem>
                <SelectItem value="heatmap">Heatmap</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {failed ? (
          <p className="text-sm text-red-700">{failed.message}</p>
        ) : !rows || !right ? (
          <Nothing>
            A map needs a facet with categories. Add one on the Classification page, or group the
            concepts of an open facet into categories.
          </Nothing>
        ) : same ? (
          <Nothing>Choose a different facet for each place.</Nothing>
        ) : loaded.length < sides.length ? (
          <Skeleton className="h-96 w-full" />
        ) : empty ? (
          <Nothing>No included paper has a value on these facets yet.</Nothing>
        ) : (
          <>
            <div ref={figure}>
              {view === "bubbles" ? (
                <MapPlot
                  rowName={rowName}
                  rows={loaded[0].data.rowLabels}
                  left={loaded.length > 1 ? loaded[0] : null}
                  right={loaded[loaded.length - 1]}
                  onCell={open}
                />
              ) : (
                <div className="space-y-6">
                  {loaded.map((s) => (
                    <Heatmap
                      key={s.name}
                      data={s.data}
                      label={`${rowName} by ${s.name}`}
                      onCell={(cell) => cell.count > 0 && open(cell)}
                    />
                  ))}
                </div>
              )}
            </div>
            {loaded.map((s) => (
              <section key={s.name} className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium">
                    {rowName} × {s.name}
                  </h3>
                  <ExportMenu
                    name="map"
                    table={(format) =>
                      saveTable(studyId, format, {
                        type: "crosstab",
                        rowDimension: rows,
                        colDimension: s.dimension,
                      })
                    }
                  />
                </div>
                <CrossTabTable data={s.data} rowName={rowName} colName={s.name} onCell={open} />
                <Counted
                  total={s.data.grandTotal}
                  without={s.data.without}
                  value="a value on both"
                  several={s.data.cells.reduce((sum, c) => sum + c.count, 0) > s.data.grandTotal}
                />
              </section>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}
