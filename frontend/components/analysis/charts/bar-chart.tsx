"use client";

import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import type { FrequencyItem } from "@/types/analysis";
import { EChart, escaped, SERIES_COLORS } from "./echarts-wrapper";

const BAR = 30;

/** Papers per category as horizontal bars, with the number and the share at each. */
export function BarChart({ items, label }: { items: FrequencyItem[]; label: string }) {
  const option = useMemo<EChartsOption>(
    () => ({
      tooltip: {
        formatter: (p) => {
          const item = items[(p as { dataIndex: number }).dataIndex];
          return `${escaped(item.label)}<br/>${item.count} papers (${item.percentage.toFixed(1)}%)`;
        },
      },
      grid: { left: 8, right: 86, top: 8, bottom: 8, containLabel: true },
      xAxis: {
        type: "value",
        minInterval: 1,
        axisLabel: { show: false },
        splitLine: { show: false },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: items.map((i) => i.label),
        axisTick: { show: false },
        axisLabel: { width: 190, overflow: "break", fontSize: 12, color: "#1f2937" },
      },
      series: [
        {
          type: "bar",
          data: items.map((i) => i.count),
          barMaxWidth: 20,
          itemStyle: { color: SERIES_COLORS[0] },
          label: {
            show: true,
            position: "right",
            color: "#1f2937",
            formatter: ({ dataIndex }) =>
              `${items[dataIndex].count} (${items[dataIndex].percentage.toFixed(1)}%)`,
          },
        },
      ],
    }),
    [items],
  );
  return <EChart option={option} height={Math.max(140, items.length * BAR + 24)} label={label} />;
}
