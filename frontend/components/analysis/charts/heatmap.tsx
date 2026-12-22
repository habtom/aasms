"use client";

import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import type { CrossTabResult } from "@/types/analysis";
import { EChart, escaped } from "./echarts-wrapper";
import type { MapCell } from "./map-plot";

const ROW = 40;

/** Two facets as a table whose cells get darker with the number of papers. */
export function Heatmap({
  data,
  label,
  onCell,
}: {
  data: CrossTabResult;
  label: string;
  onCell?: (cell: MapCell) => void;
}) {
  const cells = useMemo<MapCell[]>(() => {
    const rows = new Map(data.rowLabels.map((r) => [r.id, r.label]));
    const cols = new Map(data.colLabels.map((c) => [c.id, c.label]));
    return data.cells.map((c) => ({
      rowLabel: rows.get(c.rowId) ?? "",
      colLabel: cols.get(c.colId) ?? "",
      count: c.count,
      sourceIds: c.sourceIds,
    }));
  }, [data]);
  const option = useMemo<EChartsOption>(() => {
    const row = new Map(data.rowLabels.map((r, i) => [r.id, i]));
    const col = new Map(data.colLabels.map((c, i) => [c.id, i]));
    const most = Math.max(1, ...data.cells.map((c) => c.count));
    return {
      tooltip: {
        formatter: (p) => {
          const cell = cells[(p as { dataIndex: number }).dataIndex];
          return `${escaped(cell.rowLabel)}, ${escaped(cell.colLabel)}<br/>${cell.count} papers`;
        },
      },
      grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
      xAxis: {
        type: "category",
        data: data.colLabels.map((c) => c.label),
        axisTick: { show: false },
        axisLabel: { interval: 0, width: 90, overflow: "break", lineHeight: 14 },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: data.rowLabels.map((r) => r.label),
        axisTick: { show: false },
        axisLabel: { width: 180, overflow: "break", lineHeight: 14 },
      },
      visualMap: { show: false, min: 0, max: most, inRange: { color: ["#ffffff", "#0072b2"] } },
      series: [
        {
          type: "heatmap",
          data: data.cells.map((c, index) => ({
            value: [col.get(c.colId)!, row.get(c.rowId)!, c.count],
            index,
            label: { color: c.count > most * 0.55 ? "#ffffff" : "#1f2937" },
          })),
          label: { show: true },
          itemStyle: { borderColor: "#e5e7eb", borderWidth: 1 },
        },
      ],
    };
  }, [data, cells]);
  return (
    <EChart
      option={option}
      height={Math.max(180, data.rowLabels.length * ROW + 80)}
      label={label}
      onClick={(d) => onCell?.(cells[(d as { index: number }).index])}
    />
  );
}
