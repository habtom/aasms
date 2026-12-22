/** The analysis as tables for the paper; the page shows the same numbers. */
import type { PaperTable } from "@/lib/latex";
import type { StudyFlow } from "@/lib/study-flow";
import type { CrossTabResult, FrequencyResult, TimeSeriesResult } from "@/types/analysis";

export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "table";

/** What the percentages are of: the papers with a value, of all that are included. */
export const nNote = (total: number, without: number, value = "a value") =>
  `n = ${total} ${total === 1 ? "paper" : "papers"} with ${value}` +
  (without > 0 ? `, of ${total + without} included.` : ".");
const SEVERAL =
  " A paper can count in more than one category, so the numbers add up to more than n.";

export function frequencyTable(result: FrequencyResult, name: string): PaperTable {
  const several = result.items.reduce((sum, i) => sum + i.count, 0) > result.total;
  return {
    caption: `Papers by ${name.toLowerCase()}`,
    label: slug(name),
    columns: [{ title: name }, { title: "Papers", numeric: true }, { title: "%", numeric: true }],
    rows: result.items.map((i) => [i.label, i.count, i.percentage.toFixed(1)]),
    note: nNote(result.total, result.without) + (several ? SEVERAL : ""),
  };
}

export function crossTable(result: CrossTabResult, rowName: string, colName: string): PaperTable {
  const cell = new Map(result.cells.map((c) => [`${c.rowId}\u0000${c.colId}`, c.count]));
  const total = (list: { id: string; count: number }[], id: string) =>
    list.find((t) => t.id === id)?.count ?? 0;
  const several = result.cells.reduce((sum, c) => sum + c.count, 0) > result.grandTotal;
  return {
    caption: `Papers by ${rowName.toLowerCase()} and ${colName.toLowerCase()}`,
    label: slug(`${rowName} ${colName}`),
    columns: [
      { title: rowName },
      ...result.colLabels.map((c) => ({ title: c.label, numeric: true })),
      { title: "Papers", numeric: true },
    ],
    rows: [
      ...result.rowLabels.map((row) => [
        row.label,
        ...result.colLabels.map((col) => cell.get(`${row.id}\u0000${col.id}`) ?? 0),
        total(result.rowTotals, row.id),
      ]),
      [
        "Papers",
        ...result.colLabels.map((col) => total(result.colTotals, col.id)),
        result.grandTotal,
      ],
    ],
    note: nNote(result.grandTotal, result.without, "a value on both") + (several ? SEVERAL : ""),
  };
}

export function yearsTable(result: TimeSeriesResult, name: string | null): PaperTable {
  return {
    caption: name ? `Papers per year by ${name.toLowerCase()}` : "Papers per year",
    label: name ? slug(`years ${name}`) : "years",
    columns: [
      { title: "Year" },
      ...result.series.map((s) => ({ title: name ? s.label : "Papers", numeric: true })),
    ],
    rows: result.years.map((year, i) => [String(year), ...result.series.map((s) => s.data[i])]),
    note: nNote(result.total, result.without, name ? "a year and a value" : "a year"),
  };
}

/** The flow diagram in numbers. */
export function flowTable(flow: StudyFlow): PaperTable {
  const columns = [flow.main, ...(flow.others ? [flow.others] : [])];
  const row = (label: string, pick: (column: (typeof columns)[number]) => number) => [
    label,
    ...columns.map(pick),
    ...(columns.length > 1 ? [columns.reduce((sum, c) => sum + pick(c), 0)] : []),
  ];
  const open = columns.reduce((sum, c) => sum + c.waiting + c.textOpen + c.open, 0);
  return {
    caption: "How the papers came through the study",
    label: "flow",
    columns: [
      { title: "Step" },
      ...(columns.length > 1
        ? [
            { title: "Databases", numeric: true },
            { title: "Other routes", numeric: true },
            { title: "All", numeric: true },
          ]
        : [{ title: "Papers", numeric: true }]),
    ],
    rows: [
      row("Records identified", (c) => c.identified.reduce((sum, i) => sum + i.records, 0)),
      row("Duplicates", (c) => c.duplicates),
      row("Removed for other reasons before the screening", (c) => c.removed),
      row("Screened on title and abstract", (c) => c.screened),
      row("Excluded on title and abstract", (c) => c.outOnAbstract.papers),
      row("Full texts needed", (c) => c.sought),
      row("Full texts not at hand", (c) => c.textMissing),
      row("Assessed on the full text", (c) => c.assessed),
      row("Excluded on the full text", (c) => c.outOnText.papers),
      row("Included", (c) => c.included),
    ],
    ...(open > 0 && { note: `The study is still running: ${open} papers are not decided yet.` }),
  };
}

export function reasonsTable(flow: StudyFlow): PaperTable {
  return {
    caption: "Reasons for exclusion",
    label: "exclusion-reasons",
    columns: [
      { title: "Criterion" },
      { title: "Reason", wide: true },
      { title: "On title and abstract", numeric: true },
      { title: "On the full text", numeric: true },
    ],
    rows: flow.reasons.map(({ reason, onAbstract, onText }) => [
      reason.label,
      reason.text,
      onAbstract,
      onText,
    ]),
    note: "Every excluded paper counts once, under the first criterion that ruled it out.",
  };
}
