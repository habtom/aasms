"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getJson, saveFile } from "@/lib/client";
import type { TableFormat } from "@/lib/latex";
import {
  dimensionOptions,
  dimensionValue,
  NOTHING,
  usualMap,
  type DimensionOption,
  type MapChoice,
  type MapFacetInfo,
} from "@/lib/map-dimensions";
import type {
  CrossTabResult,
  DimensionConfig,
  FrequencyResult,
  GapAnalysis,
  MappingTableResult,
  SummaryStats,
  TimeSeriesResult,
} from "@/types/analysis";

export type { DimensionOption, MapFacetInfo };

// The key every query of the page starts with, so that one refresh reloads them all
const key = (studyId: string, ...rest: unknown[]) => ["analysis", studyId, ...rest];

function useAnalysis<T>(studyId: string, path: string, params: Record<string, unknown> | null) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    query.set(name, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  const search = query.toString();
  return useQuery({
    queryKey: key(studyId, path, search),
    queryFn: async () =>
      (await getJson<{ data: T }>(`/api/studies/${studyId}/analysis/${path}?${search}`)).data,
    enabled: params !== null,
    // Every tab says itself when its numbers are missing
    meta: { shown: true },
  });
}

/** The study's title and facets, and what can be counted. */
export function useAnalysisStudy(studyId: string) {
  const study = useQuery({
    queryKey: ["study", studyId],
    queryFn: async () =>
      (await getJson<{ data: { title: string; status: string } }>(`/api/studies/${studyId}`)).data,
  });
  const facets = useQuery({
    queryKey: ["facets", studyId],
    queryFn: async () =>
      (await getJson<{ data: MapFacetInfo[] }>(`/api/studies/${studyId}/facets`)).data,
  });
  const options = useMemo(() => dimensionOptions(facets.data ?? []), [facets.data]);
  return {
    study: study.data,
    facets: facets.data ?? [],
    /** Whether the facets are known, so that a choice made from them holds */
    ready: facets.data !== undefined,
    options,
  };
}

export const useSummary = (studyId: string) => useAnalysis<SummaryStats>(studyId, "summary", {});

export const useFrequency = (
  studyId: string,
  dimension: DimensionConfig | null,
  mode: "coverage" | "combinations",
) => useAnalysis<FrequencyResult>(studyId, "frequency", dimension && { dimension, mode });

export const useCrossTab = (
  studyId: string,
  rowDimension: DimensionConfig | null,
  colDimension: DimensionConfig | null,
) =>
  useAnalysis<CrossTabResult>(
    studyId,
    "crosstab",
    rowDimension && colDimension && { rowDimension, colDimension },
  );

export const useYears = (studyId: string, groupBy: DimensionConfig | null) =>
  useAnalysis<TimeSeriesResult>(studyId, "timeseries", { groupBy });

export const useGaps = (studyId: string, threshold: number, facetIds: string[]) =>
  useAnalysis<GapAnalysis>(studyId, "gaps", {
    threshold,
    facetIds: facetIds.length > 0 ? facetIds.join(",") : null,
  });

export const useMappingTable = (
  studyId: string,
  page: number,
  pageSize: number,
  sortBy: "title" | "year" | "venue",
) =>
  useAnalysis<MappingTableResult>(studyId, "mapping-table", {
    page,
    pageSize,
    sortBy,
    sortOrder: sortBy === "year" ? "desc" : "asc",
  });

/** Forgets everything counted so far, so that the page counts again. */
export function useRecount(studyId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: key(studyId) });
}

/** Saves one of the page's tables as a file. */
export const saveTable = (
  studyId: string,
  format: TableFormat,
  table:
    | { type: "frequency"; dimension: DimensionConfig }
    | { type: "crosstab"; rowDimension: DimensionConfig; colDimension: DimensionConfig }
    | { type: "years"; dimension: DimensionConfig | null }
    | { type: "mapping-table" },
) =>
  saveFile(`/api/studies/${studyId}/analysis/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...table, format }),
  });

/** The map's three facets: the usual ones until a person chooses others. */
export function useMapChoice(facets: MapFacetInfo[], options: DimensionOption[]) {
  const [chosen, setChosen] = useState<Partial<MapChoice>>({});
  const usual = useMemo(() => usualMap(facets, options), [facets, options]);
  const known = (value: string | undefined) =>
    value !== undefined && (value === NOTHING || options.some((o) => o.value === value));
  const choice: MapChoice = {
    rows: known(chosen.rows) ? chosen.rows! : (usual?.rows ?? NOTHING),
    left: known(chosen.left) ? chosen.left! : (usual?.left ?? NOTHING),
    right: known(chosen.right) ? chosen.right! : (usual?.right ?? NOTHING),
  };
  const dimension = (value: string) => options.find((o) => o.value === value)?.dimension ?? null;
  return {
    choice,
    choose: (part: Partial<MapChoice>) => setChosen((before) => ({ ...before, ...part })),
    rows: dimension(choice.rows),
    left: dimension(choice.left),
    right: dimension(choice.right),
  };
}

export { dimensionValue, NOTHING };
