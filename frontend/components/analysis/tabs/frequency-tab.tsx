"use client";

import { useRef, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { saveTable, useFrequency } from "@/hooks/use-analysis-page";
import type { DimensionOption } from "@/lib/map-dimensions";
import { BarChart, PieChart } from "../charts";
import { DimensionSelector, ExportMenu } from "../shared";
import { Counted, Nothing } from "../shared/counted";
import { FrequencyTable } from "../tables";
import type { OpenPapers } from "../drilldown/source-drilldown";

// More bars than this are no figure; the table shows them all
const MAX_BARS = 25;

/** How the papers spread over one facet or one field of the record. */
export function FrequencyTab({
  studyId,
  options,
  value,
  onValueChange,
  onOpen,
}: {
  studyId: string;
  options: DimensionOption[];
  value: string;
  onValueChange: (value: string) => void;
  onOpen: OpenPapers;
}) {
  const [kind, setKind] = useState<"bar" | "pie">("bar");
  const figure = useRef<HTMLDivElement>(null);
  const option = options.find((o) => o.value === value) ?? options[0];
  // In a pie every paper is in one slice, so papers with several categories get their own
  const mode = kind === "pie" && option?.group === "facet" ? "combinations" : "coverage";
  const { data, error } = useFrequency(studyId, option?.dimension ?? null, mode);
  if (!option) return null;
  const items = data?.items ?? [];
  const several = items.reduce((sum, i) => sum + i.count, 0) > (data?.total ?? 0);
  const bars = items.slice(0, MAX_BARS);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">{option.label}</CardTitle>
            <CardDescription>
              {mode === "combinations"
                ? "Papers by their combination of categories: every paper is in one slice."
                : "Papers per category. Click a category to see its papers."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DimensionSelector
              value={option.value}
              onValueChange={onValueChange}
              options={options}
              label="Count by"
            />
            <Select value={kind} onValueChange={(v) => setKind(v as "bar" | "pie")}>
              <SelectTrigger className="w-[110px]" aria-label="Kind of figure">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="bar">Bars</SelectItem>
                <SelectItem value="pie">Pie</SelectItem>
              </SelectContent>
            </Select>
            <ExportMenu
              name={`papers-by-${option.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
              figure={figure}
              table={(format) =>
                saveTable(studyId, format, { type: "frequency", dimension: option.dimension })
              }
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {error && !data ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Skeleton className="h-64 w-full" />
        ) : data.total === 0 ? (
          <Nothing>No included paper has a value here yet.</Nothing>
        ) : (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <div ref={figure}>
                {kind === "bar" ? (
                  <BarChart items={bars} label={`Papers by ${option.label}`} />
                ) : (
                  <PieChart
                    items={bars.filter((i) => i.count > 0)}
                    label={`Papers by ${option.label}`}
                  />
                )}
                {items.length > bars.length && (
                  <p className="text-xs text-muted-foreground">
                    The {MAX_BARS} most frequent of {items.length}; the table has them all.
                  </p>
                )}
              </div>
              <FrequencyTable
                items={items}
                name={mode === "combinations" ? "Combination" : option.label}
                onItem={(item) => onOpen(item.label, item.sourceIds)}
              />
            </div>
            <Counted total={data.total} without={data.without} several={several} className="mt-4" />
          </>
        )}
      </CardContent>
    </Card>
  );
}
