"use client";

import { useRef, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { saveTable, useYears } from "@/hooks/use-analysis-page";
import { NOTHING, type DimensionOption } from "@/lib/map-dimensions";
import { cn } from "@/lib/utils";
import { LineChart } from "../charts";
import { DimensionSelector, ExportMenu } from "../shared";
import { Counted, Nothing } from "../shared/counted";

// More lines than this cannot be told apart
const MAX_LINES = 6;

/** Papers per year, in all or by the categories of a facet. */
export function TrendsTab({ studyId, options }: { studyId: string; options: DimensionOption[] }) {
  const [value, setValue] = useState(NOTHING);
  const [picked, setPicked] = useState<string[] | null>(null);
  const figure = useRef<HTMLDivElement>(null);
  const option = options.find((o) => o.value === value) ?? null;
  const { data, error } = useYears(studyId, option?.dimension ?? null);
  // The largest categories first, until a person picks others
  const shown = picked ?? data?.series.slice(0, MAX_LINES).map((s) => s.id) ?? [];
  const toggle = (id: string) =>
    setPicked(shown.includes(id) ? shown.filter((s) => s !== id) : [...shown, id]);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Papers per year</CardTitle>
            <CardDescription>
              {option ? `By ${option.label.toLowerCase()}.` : "All included papers."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DimensionSelector
              value={value}
              onValueChange={(next) => {
                setValue(next);
                setPicked(null);
              }}
              options={options.filter((o) => o.value !== "publication-year")}
              none="All papers together"
              label="Compare by"
            />
            <ExportMenu
              name="papers-per-year"
              figure={figure}
              table={(format) =>
                saveTable(studyId, format, { type: "years", dimension: option?.dimension ?? null })
              }
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && !data ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Skeleton className="h-80 w-full" />
        ) : data.total === 0 ? (
          <Nothing>No included paper has a year yet.</Nothing>
        ) : (
          <>
            {option && data.series.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categories to show">
                {data.series.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={shown.includes(s.id)}
                    onClick={() => toggle(s.id)}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-xs",
                      shown.includes(s.id)
                        ? "border-primary bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {s.label} ({s.data.reduce((sum, n) => sum + n, 0)})
                  </button>
                ))}
              </div>
            )}
            <div ref={figure}>
              <LineChart
                data={
                  option
                    ? { ...data, series: data.series.filter((s) => shown.includes(s.id)) }
                    : data
                }
                label={option ? `Papers per year by ${option.label}` : "Papers per year"}
              />
            </div>
            <Counted
              total={data.total}
              without={data.without}
              value={option ? "a year and a value" : "a year"}
            />
            {data.partialYear && (
              <p className="text-xs text-muted-foreground">
                {data.partialYear.year} is not complete: the last papers were added on{" "}
                {data.partialYear.addedOn}.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
