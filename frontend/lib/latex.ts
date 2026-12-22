/** Tables for the paper: LaTeX with booktabs, and Markdown. */

const SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

/** Text as LaTeX prints it, with its special characters escaped. */
export const latexText = (text: string) =>
  text.replace(/[\\~^&%$#_{}]/g, (c) => SPECIAL[c] ?? `\\${c}`);

export type TableCell = string | number | null | undefined;

export interface PaperTable {
  caption: string;
  /** For \ref, without the prefix */
  label: string;
  columns: {
    title: string;
    numeric?: boolean;
    /** Long text: a column that breaks lines */ wide?: boolean;
  }[];
  rows: TableCell[][];
  /** What a reader needs to know to read the numbers right */
  note?: string;
}

const text = (cell: TableCell) => (cell === null || cell === undefined ? "" : String(cell));

export function latexTable(table: PaperTable): string {
  const wide = table.columns.some((c) => c.wide);
  const spec = table.columns.map((c) => (c.wide ? "X" : c.numeric ? "r" : "l")).join("");
  const row = (cells: TableCell[]) => `${cells.map((c) => latexText(text(c))).join(" & ")} \\\\`;
  return [
    `% Needs \\usepackage{booktabs${wide ? ",tabularx" : ""}}`,
    "\\begin{table}",
    `\\caption{${latexText(table.caption)}}`,
    `\\label{tab:${table.label}}`,
    "\\centering",
    wide ? `\\begin{tabularx}{\\textwidth}{${spec}}` : `\\begin{tabular}{${spec}}`,
    "\\toprule",
    row(table.columns.map((c) => c.title)),
    "\\midrule",
    ...table.rows.map(row),
    "\\bottomrule",
    wide ? "\\end{tabularx}" : "\\end{tabular}",
    ...(table.note ? ["", `\\smallskip\\footnotesize ${latexText(table.note)}`] : []),
    "\\end{table}",
    "",
  ].join("\n");
}

export function markdownTable(table: PaperTable): string {
  const cell = (c: TableCell) =>
    text(c)
      .replace(/\|/g, "\\|")
      .replace(/\s*\n\s*/g, " ");
  const row = (cells: TableCell[]) => `| ${cells.map(cell).join(" | ")} |`;
  return [
    `**${table.caption}**`,
    "",
    row(table.columns.map((c) => c.title)),
    `| ${table.columns.map((c) => (c.numeric ? "---:" : "---")).join(" | ")} |`,
    ...table.rows.map(row),
    ...(table.note ? ["", table.note] : []),
    "",
  ].join("\n");
}
