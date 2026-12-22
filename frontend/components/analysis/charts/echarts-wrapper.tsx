"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, LineChart, PieChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { LabelLayout } from "echarts/features";
// Drawn as SVG, so that a figure can be saved for the paper as it stands on the page
import { SVGRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";

echarts.use([
  BarChart,
  HeatmapChart,
  LineChart,
  PieChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
  LabelLayout,
  SVGRenderer,
]);

/** Colors that people with a color vision deficiency can tell apart (Okabe and Ito). */
export const SERIES_COLORS = [
  "#0072b2",
  "#e69f00",
  "#009e73",
  "#cc79a7",
  "#56b4e9",
  "#d55e00",
  "#8a8a8a",
  "#7a5195",
  "#b8a800",
];

/** The text of a label in a tooltip, which ECharts would otherwise read as HTML. */
export const escaped = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function EChart({
  option,
  height = 400,
  label,
  onClick,
}: {
  option: EChartsOption;
  height?: number;
  /** What the figure shows, for people who cannot see it */
  label: string;
  /** With the data item that was clicked */
  onClick?: (data: unknown) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const clicked = useRef(onClick);
  useEffect(() => {
    clicked.current = onClick;
  }, [onClick]);

  useEffect(() => {
    const instance = echarts.init(box.current!);
    chart.current = instance;
    instance.on("click", (event) => clicked.current?.(event.data));
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(box.current!);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(
      { textStyle: { fontFamily: "Helvetica, Arial, sans-serif" }, animation: false, ...option },
      true,
    );
  }, [option]);

  return <div ref={box} data-figure role="img" aria-label={label} style={{ height }} />;
}
