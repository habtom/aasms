"use client";

import { useMemo } from "react";
import type { EChartsOption } from "echarts";
import type { FrequencyItem } from "@/types/analysis";
import { EChart, escaped, SERIES_COLORS } from "./echarts-wrapper";

/** Papers by category, or by combination of categories, with every paper in one slice. */
export function PieChart({ items, label }: { items: FrequencyItem[]; label: string }) {
  const option = useMemo<EChartsOption>(
    () => ({
      tooltip: {
        formatter: (p) => {
          const item = items[(p as { dataIndex: number }).dataIndex];
          return `${escaped(item.label)}<br/>${item.count} papers (${item.percentage.toFixed(1)}%)`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["38%", "62%"],
          data: items.map((i, index) => ({
            name: i.label,
            value: i.count,
            itemStyle: { color: SERIES_COLORS[index % SERIES_COLORS.length] },
          })),
          label: {
            width: 130,
            overflow: "break",
            color: "#1f2937",
            formatter: ({ dataIndex }) =>
              `${items[dataIndex].label}\n${items[dataIndex].count} (${items[dataIndex].percentage.toFixed(1)}%)`,
          },
        },
      ],
    }),
    [items],
  );
  return <EChart option={option} height={420} label={label} />;
}
