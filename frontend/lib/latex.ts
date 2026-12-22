/** Tables for the paper: LaTeX with booktabs, Markdown, and CSV. */
import { toCsv } from "@/lib/services/export/csv";

const SPECIAL: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
  // Signs from titles that pdfLaTeX has no letter for
  ...Object.fromEntries(
    Object.entries({
      α: "alpha",
      β: "beta",
      γ: "gamma",
      δ: "delta",
      ε: "epsilon",
      θ: "theta",
      λ: "lambda",
      μ: "mu",
      π: "pi",
      σ: "sigma",
      τ: "tau",
      φ: "phi",
      ψ: "psi",
      ω: "omega",
      Δ: "Delta",
      Σ: "Sigma",
      Ω: "Omega",
      "×": "times",
      "≤": "leq",
      "≥": "geq",
      "→": "rightarrow",
      "∞": "infty",
    }).map(([sign, name]) => [sign, `$\\${name}$`]),
  ),
  "²": "\\textsuperscript{2}",
  "³": "\\textsuperscript{3}",
};
const SPECIAL_SIGNS = new RegExp(
  `[&%$#_{}${Object.keys(SPECIAL).join("").replace(/[\\^]/g, "\\$&")}]`,
  "g",
);

/** Text as LaTeX prints it, with its special characters escaped. */
export const latexText = (text: string) =>
  text.replace(SPECIAL_SIGNS, (c) => SPECIAL[c] ?? `\\${c}`);

/** A cell; `tex` is LaTeX to print as it is, with the words other formats show. */
export type TableCell = string | number | null | undefined | { text: string; tex: string };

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
  /** Goes over several pages, like the list of the included papers */
  long?: boolean;
  /** What a reader needs to know to read the numbers right */
  note?: string;
}

const text = (cell: TableCell) =>
  cell === null || cell === undefined ? "" : typeof cell === "object" ? cell.text : String(cell);
const tex = (cell: TableCell) =>
  cell !== null && typeof cell === "object" ? cell.tex : latexText(text(cell));

export function latexTable(table: PaperTable): string {
  const wide = table.columns.some((c) => c.wide);
  const spec = table.columns.map((c) => (c.wide ? "X" : c.numeric ? "r" : "l")).join("");
  const row = (cells: TableCell[]) =>
    `${cells
      // A minus sign, not a hyphen
      .map((c, i) => (table.columns[i].numeric ? tex(c).replace(/^-(?=\d)/, "$$-$$") : tex(c)))
      .join(" & ")} \\\\`;
  const heading = [`\\caption{${latexText(table.caption)}}`, `\\label{tab:${table.label}}`];
  const note = table.note ? [`\\smallskip\\footnotesize ${latexText(table.note)}`] : [];
  const head = ["\\toprule", row(table.columns.map((c) => c.title)), "\\midrule"];
  if (table.long) {
    return [
      "% Needs \\usepackage{booktabs,xltabular}",
      `\\begin{xltabular}{\\textwidth}{${wide ? spec : spec.replace(/l/, "X")}}`,
      `${heading.join("")}\\\\`,
      ...head,
      "\\endfirsthead",
      ...head,
      "\\endhead",
      "\\bottomrule",
      "\\endfoot",
      ...table.rows.map(row),
      "\\end{xltabular}",
      ...(note.length ? [`{${note[0]}\\par}`] : []),
      "",
    ].join("\n");
  }
  return [
    `% Needs \\usepackage{booktabs${wide ? ",tabularx" : ""}}`,
    "\\begin{table}",
    ...heading,
    "\\centering",
    wide ? `\\begin{tabularx}{\\textwidth}{${spec}}` : `\\begin{tabular}{${spec}}`,
    ...head,
    ...table.rows.map(row),
    "\\bottomrule",
    wide ? "\\end{tabularx}" : "\\end{tabular}",
    ...(note.length ? ["", ...note] : []),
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

export const csvTable = (table: PaperTable): string =>
  toCsv(
    table.columns.map((c) => c.title),
    [
      ...table.rows.map((row) =>
        row.map((c) => (c !== null && typeof c === "object" ? c.text : c)),
      ),
      ...(table.note ? [[], [table.note]] : []),
    ],
  );

export const TABLE_FORMATS = {
  tex: { label: "LaTeX", type: "application/x-tex; charset=utf-8", write: latexTable },
  md: { label: "Markdown", type: "text/markdown; charset=utf-8", write: markdownTable },
  csv: { label: "CSV", type: "text/csv; charset=utf-8", write: csvTable },
} as const;
export type TableFormat = keyof typeof TABLE_FORMATS;
export const isTableFormat = (value: unknown): value is TableFormat =>
  typeof value === "string" && value in TABLE_FORMATS;
