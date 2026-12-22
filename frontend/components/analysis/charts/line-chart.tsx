"use client";

import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import type { TimeSeriesResult } from "@/types/analysis";
import { EChart, SERIES_COLORS } from "./echarts-wrapper";

const SYMBOLS = ["circle", "rect", "triangle", "diamond", "emptyCircle", "emptyRect"];

/** Papers per year: bars for all papers, a line for each category to compare. */
export function LineChart({ data, label }: { data: TimeSeriesResult; label: string }) {
  const option = useMemo<EChartsOption>(() => {
    const alone = data.series.length === 1;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: alone ? "shadow" : "line" } },
      ...(!alone && { legend: { top: 0, type: "scroll" as const } }),
      grid: { left: 28, right: 16, top: alone ? 16 : 40, bottom: 8, containLabel: true },
      xAxis: { type: "category", data: data.years.map(String), axisTick: { show: false } },
      yAxis: {
        type: "value",
        name: "Papers",
        nameLocation: "middle",
        nameGap: 32,
        minInterval: 1,
      },
      series: data.series.map((s, i) => ({
        name: s.label,
        type: alone ? ("bar" as const) : ("line" as const),
        data: s.data,
        barMaxWidth: 34,
        symbol: SYMBOLS[i % SYMBOLS.length],
        symbolSize: 7,
        itemStyle: { color: SERIES_COLORS[i % SERIES_COLORS.length] },
        ...(alone && { label: { show: true, position: "top" as const, color: "#1f2937" } }),
      })),
    };
  }, [data]);
  return <EChart option={option} height={380} label={label} />;
}
