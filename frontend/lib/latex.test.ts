import { describe, expect, it } from "vitest";
import { csvTable, latexTable, latexText, markdownTable, type PaperTable } from "./latex";

const table: PaperTable = {
  caption: "Papers by type & year",
  label: "types",
  columns: [{ title: "Type" }, { title: "Papers", numeric: true }],
  rows: [
    ["R&D | 50%", 3],
    ["Other", null],
    ["Kappa", "-0.20"],
  ],
  note: "n = 3",
};

describe("tables for the paper", () => {
  it("escapes what LaTeX would read as a command", () => {
    expect(latexText("50% of R&D_x {a} #1 $2 ~ ^ \\cite")).toBe(
      "50\\% of R\\&D\\_x \\{a\\} \\#1 \\$2 \\textasciitilde{} \\textasciicircum{} \\textbackslash{}cite",
    );
  });

  it("prints signs of titles that LaTeX has no letter for", () => {
    expect(latexText("α-β search ≤ O(n²)")).toBe(
      "$\\alpha$-$\\beta$ search $\\leq$ O(n\\textsuperscript{2})",
    );
  });

  it("writes a booktabs table with its caption, label and note", () => {
    const tex = latexTable(table);
    expect(tex).toContain("\\caption{Papers by type \\& year}");
    expect(tex).toContain("\\label{tab:types}");
    expect(tex).toContain("\\begin{tabular}{lr}");
    expect(tex).toContain(
      "R\\&D | 50\\% & 3 \\\\\nOther &  \\\\\nKappa & $-$0.20 \\\\\n\\bottomrule",
    );
    expect(tex).toContain("\\footnotesize n = 3");
  });

  it("breaks lines in a table with long texts", () => {
    const tex = latexTable({ ...table, columns: [{ title: "Text", wide: true }, { title: "n" }] });
    expect(tex).toContain("\\begin{tabularx}{\\textwidth}{Xl}");
    expect(tex).toContain("booktabs,tabularx");
  });

  it("lets a long table go over several pages", () => {
    const tex = latexTable({ ...table, long: true });
    expect(tex).toContain("\\begin{xltabular}{\\textwidth}{Xr}");
    expect(tex).toContain("\\endfirsthead");
    expect(tex).not.toContain("\\begin{table}");
  });

  it("prints a citation in LaTeX and its words elsewhere", () => {
    const cited: PaperTable = {
      ...table,
      note: undefined,
      rows: [[{ text: "He et al. 2024", tex: "\\cite{he2024}" }, 1]],
    };
    expect(latexTable(cited)).toContain("\\cite{he2024} & 1");
    expect(markdownTable(cited)).toContain("| He et al. 2024 | 1 |");
    expect(csvTable(cited)).toContain('"He et al. 2024","1"');
  });

  it("writes the same table as Markdown", () => {
    expect(markdownTable(table)).toBe(
      "**Papers by type & year**\n\n| Type | Papers |\n| --- | ---: |\n| R&D \\| 50% | 3 |\n| Other |  |\n| Kappa | -0.20 |\n\nn = 3\n",
    );
  });
});
