"use client";

import { Fragment } from "react";
import type { FlowColumn, FlowExclusions, StudyFlow } from "@/lib/study-flow";
import { cutText } from "@/lib/svg-text";
import type { ExclusionReason } from "@/types/analysis";

// Layout, in the units of the drawing
const LEFT = 34;
const MAIN_W = 232;
const SIDE_W = 262;
const LINK = 28;
const COLUMN_GAP = 34;
const ROW_GAP = 26;
const PAD = 10;
const LINE = 15;
const SIZE = 11;
const MAX_REASONS = 9;
const COLUMN_W = MAIN_W + LINK + SIDE_W;

const INK = "#1f2937";
const MUTED = "#6b7280";
const OPEN = "#b45309";

interface Box {
  title: string;
  n: number;
  items: string[];
  /** What is not settled yet, while the study is running */
  open?: string | null;
}

const count = (n: number) => `(n = ${n.toLocaleString("en-US")})`;

/** One line of an exclusion box: "I2 Long-horizon planning (n = 120)" */
export function reasonLine(reason: ExclusionReason): string {
  const number = ` ${count(reason.papers)}`;
  const text = `${reason.label ? `${reason.label} ` : ""}${reason.text.replace(/\s+/g, " ").trim()}`;
  const room = SIDE_W - 2 * PAD - number.length * SIZE * 0.52;
  return `${cutText(text, room, SIZE)}${number}`;
}

function exclusionBox(title: string, out: FlowExclusions): Box {
  const reasons = out.reasons.filter((r) => r.papers > 0);
  const shown = reasons.length > MAX_REASONS ? reasons.slice(0, MAX_REASONS - 1) : reasons;
  return {
    title,
    n: out.papers,
    items:
      out.papers === 0
        ? []
        : [
            `By the tool ${count(out.byTool)}, by a person ${count(out.byPerson)}`,
            ...shown.map(reasonLine),
            ...(shown.length < reasons.length
              ? [`${reasons.length - shown.length} more in the table below`]
              : []),
          ],
  };
}

/** The boxes of one column: what goes on at each step, and what leaves the study there. */
function boxesOf(column: FlowColumn, title: string): { main: Box; side: Box | null }[] {
  const total = column.identified.reduce((sum, i) => sum + i.records, 0);
  const open = (n: number, words: string) =>
    n > 0 ? `${n.toLocaleString("en-US")} ${words}` : null;
  return [
    {
      main: {
        title,
        n: total,
        items: column.identified.map((i) =>
          cutText(`${i.label} ${count(i.records)}`, MAIN_W - 2 * PAD, SIZE),
        ),
        open: open(column.open, "not gone through yet"),
      },
      side:
        column.duplicates + column.removed > 0
          ? {
              title: "Removed before the screening",
              n: column.duplicates + column.removed,
              items: [
                `Duplicates ${count(column.duplicates)}`,
                ...(column.removed > 0 ? [`Other reasons ${count(column.removed)}`] : []),
              ],
            }
          : null,
    },
    {
      main: {
        title: "Screened on title and abstract",
        n: column.screened,
        items: [],
        open: open(column.waiting, "not decided yet"),
      },
      side: exclusionBox("Excluded on title and abstract", column.outOnAbstract),
    },
    {
      main: { title: "Full texts needed", n: column.sought, items: [] },
      side:
        column.textMissing > 0
          ? { title: "Full text not at hand", n: column.textMissing, items: [] }
          : null,
    },
    {
      main: {
        title: "Assessed on the full text",
        n: column.assessed,
        items: [],
        open: open(column.textOpen, "not decided yet"),
      },
      side: exclusionBox("Excluded on the full text", column.outOnText),
    },
  ];
}

const heightOf = (box: Box) => 2 * PAD + LINE * (2 + box.items.length + (box.open ? 1 : 0)) - 2;

function FlowBox({ box, x, y, w }: { box: Box; x: number; y: number; w: number }) {
  const line = (i: number) => y + PAD + SIZE - 1 + i * LINE;
  return (
    <g>
      <rect x={x} y={y} width={w} height={heightOf(box)} rx={4} fill="#ffffff" stroke="#9ca3af" />
      <text x={x + PAD} y={line(0)} fontSize={12} fontWeight={600} fill={INK}>
        {box.title}
      </text>
      <text x={x + PAD} y={line(1)} fontSize={12} fill={INK}>
        {count(box.n)}
      </text>
      {box.items.map((item, i) => (
        <text key={i} x={x + PAD} y={line(2 + i)} fontSize={SIZE} fill={MUTED}>
          {item}
        </text>
      ))}
      {box.open && (
        <text x={x + PAD} y={line(2 + box.items.length)} fontSize={SIZE} fill={OPEN}>
          {box.open}
        </text>
      )}
    </g>
  );
}

const arrow = { stroke: "#6b7280", strokeWidth: 1.2, fill: "none", markerEnd: "url(#flow-arrow)" };

/**
 * How the papers came through the study, after the PRISMA 2020 flow diagram: databases on
 * the left, snowballing and papers added by hand on the right when there are any.
 */
export function PrismaFlowDiagram({ flow }: { flow: StudyFlow }) {
  const byHandOnly = flow.main.identified.every((i) => i.label === "Added by hand");
  const columns = [
    boxesOf(flow.main, byHandOnly ? "Records identified" : "Records identified in databases"),
    ...(flow.others ? [boxesOf(flow.others, "Records identified by other routes")] : []),
  ];
  const width = LEFT + columns.length * COLUMN_W + (columns.length - 1) * COLUMN_GAP + 6;

  // The rows line up across the columns
  const rows: { y: number; h: number }[] = [];
  let y = 8;
  for (let i = 0; i < columns[0].length; i++) {
    const h = Math.max(
      ...columns.flatMap((c) => [heightOf(c[i].main), c[i].side ? heightOf(c[i].side!) : 0]),
    );
    rows.push({ y, h });
    y += h + ROW_GAP;
  }
  const included: Box = {
    title: "Included in the study",
    n: flow.included,
    items: flow.included > 0 ? [`Classified ${count(flow.classified)}`] : [],
  };
  const height = y + heightOf(included) + 8;
  const mainX = (c: number) => LEFT + c * (COLUMN_W + COLUMN_GAP);

  const stages = [
    { label: "Identification", from: rows[0].y, to: rows[0].y + rows[0].h },
    { label: "Screening", from: rows[1].y, to: rows[3].y + rows[3].h },
    { label: "Included", from: y, to: y + heightOf(included) },
  ];

  return (
    <div className="space-y-4">
      <div data-figure className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="mx-auto block"
          style={{
            width: "100%",
            minWidth: columns.length > 1 ? 860 : 520,
            maxWidth: width * 1.15,
          }}
          fontFamily="Helvetica, Arial, sans-serif"
          role="img"
          aria-label="Flow diagram: how many papers came in, were excluded and are included"
        >
          <defs>
            <marker
              id="flow-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,0.5 L7,4 L0,7.5 Z" fill="#6b7280" />
            </marker>
          </defs>
          {stages.map((stage) => (
            <g key={stage.label}>
              <rect
                x={2}
                y={stage.from}
                width={20}
                height={stage.to - stage.from}
                rx={4}
                fill="#e5e7eb"
              />
              <text
                transform={`translate(16 ${(stage.from + stage.to) / 2}) rotate(-90)`}
                textAnchor="middle"
                fontSize={stage.to - stage.from < 70 ? 9.5 : 11}
                fontWeight={600}
                fill={INK}
              >
                {stage.label}
              </text>
            </g>
          ))}
          {columns.map((column, c) => (
            <Fragment key={c}>
              {column.map(({ main, side }, i) => {
                const x = mainX(c);
                const down = i + 1 < rows.length ? rows[i + 1].y : y;
                const middle = rows[i].y + Math.min(24, heightOf(main) / 2);
                return (
                  <g key={i}>
                    <FlowBox box={main} x={x} y={rows[i].y} w={MAIN_W} />
                    <path
                      d={`M${x + MAIN_W / 2} ${rows[i].y + heightOf(main)} V${down - 1}`}
                      {...arrow}
                    />
                    {side && (
                      <>
                        <path d={`M${x + MAIN_W} ${middle} H${x + MAIN_W + LINK - 1}`} {...arrow} />
                        <FlowBox box={side} x={x + MAIN_W + LINK} y={rows[i].y} w={SIDE_W} />
                      </>
                    )}
                  </g>
                );
              })}
            </Fragment>
          ))}
          <FlowBox
            box={included}
            x={mainX(0)}
            y={y}
            w={columns.length > 1 ? mainX(1) + MAIN_W - mainX(0) : MAIN_W}
          />
        </svg>
      </div>
      <ReasonsTable flow={flow} />
    </div>
  );
}

/** The reasons in full, by step, with how many papers each criterion rules out at all. */
function ReasonsTable({ flow }: { flow: StudyFlow }) {
  if (flow.reasons.length === 0) return null;
  const number = "px-2 py-1 text-right tabular-nums";
  return (
    <div className="text-sm">
      <table className="w-full">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-1 pr-2 font-medium">Reason for exclusion</th>
            <th className={`${number} font-medium`}>On title and abstract</th>
            <th className={`${number} font-medium`}>On the full text</th>
            <th className={`${number} font-medium`}>Ruled out by it at all</th>
          </tr>
        </thead>
        <tbody>
          {flow.reasons.map(({ reason, onAbstract, onText }) => (
            <tr key={reason.key} className="border-b align-top last:border-0">
              <td className="py-1 pr-2">
                {reason.label && <span className="mr-1 font-medium">{reason.label}</span>}
                {reason.text}
                {reason.earlierWording && (
                  <span className="text-muted-foreground"> (an earlier wording)</span>
                )}
              </td>
              <td className={number}>{onAbstract}</td>
              <td className={number}>{onText}</td>
              <td className={number}>{reason.excludedBy}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">
        Every excluded paper counts once, under the first criterion that ruled it out in the order
        I1, I2, ..., E1, E2, ..., or under the one a person named. The last column counts a paper
        under every criterion that ruled it out. Undecided criteria rule nothing out.
      </p>
    </div>
  );
}
