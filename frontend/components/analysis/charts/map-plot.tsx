"use client";

import { textWidth, wrapText } from "@/lib/svg-text";
import type { CrossTabResult, LabeledItem } from "@/types/analysis";

export interface MapCell {
  rowLabel: string;
  colLabel: string;
  count: number;
  sourceIds: string[];
}

export interface MapSide {
  name: string;
  data: CrossTabResult;
}

const INK = "#1f2937";
const MUTED = "#6b7280";
const LINE = "#d1d5db";
const TINTS = [
  { fill: "#d6e6f4", stroke: "#0072b2" },
  { fill: "#fbe3bd", stroke: "#b36b00" },
];
const LABELS = 156;
const LABEL_SIZE = 11.5;
const COLUMN_SIZE = 10.5;
const EDGE = 22;

/**
 * A systematic map as a bubble plot (Petersen et al. 2008, Figure 3): the topic in rows,
 * a second facet to the left of its names and a third to the right. The area of a bubble
 * grows with the number of papers in it; the percentages are of the papers on its side.
 */
export function MapPlot({
  rowName,
  rows,
  left,
  right,
  onCell,
}: {
  rowName: string;
  rows: LabeledItem[];
  /** Without it the names stand at the left edge */
  left: MapSide | null;
  right: MapSide;
  onCell?: (cell: MapCell) => void;
}) {
  const columns = (left?.data.colLabels.length ?? 0) + right.data.colLabels.length;
  const step = Math.min(92, Math.max(58, 880 / Math.max(1, columns)));
  const biggest = Math.min(step, 64) / 2 - 2;
  const names = rows.map((r) => wrapText(r.label, LABELS - 12, LABEL_SIZE, 3));
  const rowStep = Math.max(2 * biggest + 6, ...names.map((n) => n.length * 14 + 10));
  const most = Math.max(
    1,
    ...[left, right].flatMap((side) => side?.data.cells.map((c) => c.count) ?? []),
  );
  const radius = (count: number) => biggest * Math.sqrt(count / most);

  const top = 34;
  const bottom = top + rows.length * rowStep;
  const leftWidth = left ? left.data.colLabels.length * step + EDGE : 0;
  const labelsAt = leftWidth;
  const rightAt = leftWidth + LABELS;
  const columnLines = (side: MapSide) =>
    side.data.colLabels.map((c) => wrapText(c.label, step - 4, COLUMN_SIZE, 4));
  const deepest = Math.max(
    1,
    ...[left, right].flatMap((side) => (side ? columnLines(side).map((l) => l.length) : [])),
  );
  const height = bottom + 18 + deepest * 13 + 18 + 26;
  const width = rightAt + right.data.colLabels.length * step + EDGE;
  const rowY = (i: number) => top + (i + 0.5) * rowStep;

  const side = (part: MapSide, at: number, tint: (typeof TINTS)[number]) => {
    const { colLabels, cells, colTotals, grandTotal } = part.data;
    const x = new Map(colLabels.map((c, i) => [c.id, at + (i + 0.5) * step]));
    const y = new Map(rows.map((r, i) => [r.id, rowY(i)]));
    const lines = columnLines(part);
    const end = at + colLabels.length * step;
    return (
      <g>
        {rows.map((r, i) => (
          <line
            key={r.id}
            x1={at}
            x2={end}
            y1={rowY(i)}
            y2={rowY(i)}
            stroke={LINE}
            strokeDasharray="3 3"
          />
        ))}
        {colLabels.map((c, i) => (
          <g key={c.id}>
            <line
              x1={x.get(c.id)}
              x2={x.get(c.id)}
              y1={top}
              y2={bottom + 5}
              stroke={LINE}
              strokeDasharray="3 3"
            />
            <text textAnchor="middle" fontSize={COLUMN_SIZE} fill={INK}>
              {lines[i].map((line, l) => (
                <tspan key={l} x={x.get(c.id)} y={bottom + 18 + l * 13}>
                  {line}
                </tspan>
              ))}
              <tspan x={x.get(c.id)} y={bottom + 18 + deepest * 13 + 2} fill={MUTED}>
                {total(colTotals.find((t) => t.id === c.id)?.count ?? 0, grandTotal)}
              </tspan>
            </text>
          </g>
        ))}
        <line x1={at} x2={end} y1={bottom + 5} y2={bottom + 5} stroke={MUTED} />
        <text
          x={(at + end) / 2}
          y={bottom + 18 + deepest * 13 + 24}
          textAnchor="middle"
          fontSize={12}
          fill={INK}
        >
          <tspan fontWeight={700}>{part.name}</tspan>
          <tspan fill={MUTED}> (n = {grandTotal})</tspan>
        </text>
        {cells
          .filter((cell) => cell.count > 0)
          .map((cell) => {
            const cx = x.get(cell.colId)!;
            const cy = y.get(cell.rowId)!;
            const r = radius(cell.count);
            const count = String(cell.count);
            const inside = textWidth(count, 11) <= 2 * r - 4;
            const about: MapCell = {
              rowLabel: rows.find((row) => row.id === cell.rowId)!.label,
              colLabel: colLabels.find((col) => col.id === cell.colId)!.label,
              count: cell.count,
              sourceIds: cell.sourceIds,
            };
            const words = `${about.rowLabel}, ${about.colLabel}: ${cell.count} ${cell.count === 1 ? "paper" : "papers"}`;
            const share = `${cell.percentage.toFixed(1)}%`;
            return (
              <g
                key={`${cell.rowId}-${cell.colId}`}
                {...(onCell && {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": words,
                  className: "cursor-pointer outline-none focus-visible:opacity-70",
                  onClick: () => onCell(about),
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onCell(about);
                    }
                  },
                })}
              >
                <title>{`${words} (${share})`}</title>
                <circle cx={cx} cy={cy} r={r} fill={tint.fill} stroke={tint.stroke} />
                {inside ? (
                  <>
                    <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11} fill={INK}>
                      {count}
                    </text>
                    <text x={cx + r * 0.72 + 2} y={cy + r * 0.72 + 9} fontSize={8.5} fill={MUTED}>
                      {share}
                    </text>
                  </>
                ) : (
                  <text x={cx + r + 2} y={cy - 2} fontSize={9.5} fill={INK}>
                    {count}
                    <tspan x={cx + r + 2} dy={10} fontSize={8.5} fill={MUTED}>
                      {share}
                    </tspan>
                  </text>
                )}
              </g>
            );
          })}
      </g>
    );
  };

  return (
    <div data-figure className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mx-auto block"
        style={{ width: "100%", minWidth: Math.min(width, 760), maxWidth: width * 1.2 }}
        fontFamily="Helvetica, Arial, sans-serif"
        role="group"
        aria-label={`Systematic map: ${rowName} by ${[left?.name, right.name].filter(Boolean).join(" and ")}`}
      >
        <rect width={width} height={height} fill="#ffffff" />
        <text
          x={labelsAt + LABELS / 2}
          y={16}
          textAnchor="middle"
          fontSize={12}
          fontWeight={700}
          fill={INK}
        >
          {wrapText(rowName, LABELS + 40, 12, 1)[0]}
        </text>
        {left && side(left, EDGE, TINTS[0])}
        {side(right, rightAt, TINTS[1])}
        {names.map((lines, i) => (
          <text key={rows[i].id} textAnchor="middle" fontSize={LABEL_SIZE} fill={INK}>
            {lines.map((line, l) => (
              <tspan
                key={l}
                x={labelsAt + LABELS / 2}
                y={rowY(i) + 4 + (l - (lines.length - 1) / 2) * 14}
              >
                {line}
              </tspan>
            ))}
          </text>
        ))}
      </svg>
    </div>
  );
}

const total = (count: number, of: number) =>
  `${count}${of > 0 ? ` (${Math.round((count / of) * 100)}%)` : ""}`;
