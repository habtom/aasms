import { describe, expect, it } from "vitest";
import { latexTable, latexText, markdownTable, type PaperTable } from "./latex";

const table: PaperTable = {
  caption: "Papers by type & year",
  label: "types",
  columns: [{ title: "Type" }, { title: "Papers", numeric: true }],
  rows: [
    ["R&D | 50%", 3],
    ["Other", null],
  ],
  note: "n = 3",
};

describe("tables for the paper", () => {
  it("escapes what LaTeX would read as a command", () => {
    expect(latexText("50% of R&D_x {a} #1 $2 ~ ^ \\cite")).toBe(
      "50\\% of R\\&D\\_x \\{a\\} \\#1 \\$2 \\textasciitilde{} \\textasciicircum{} \\textbackslash{}cite",
    );
  });

  it("writes a booktabs table with its caption, label and note", () => {
    const tex = latexTable(table);
    expect(tex).toContain("\\caption{Papers by type \\& year}");
    expect(tex).toContain("\\label{tab:types}");
    expect(tex).toContain("\\begin{tabular}{lr}");
    expect(tex).toContain("R\\&D | 50\\% & 3 \\\\\nOther &  \\\\\n\\bottomrule");
    expect(tex).toContain("\\footnotesize n = 3");
  });

  it("breaks lines in a table with long texts", () => {
    const tex = latexTable({ ...table, columns: [{ title: "Text", wide: true }, { title: "n" }] });
    expect(tex).toContain("\\begin{tabularx}{\\textwidth}{Xl}");
    expect(tex).toContain("booktabs,tabularx");
  });

  it("writes the same table as Markdown", () => {
    expect(markdownTable(table)).toBe(
      "**Papers by type & year**\n\n| Type | Papers |\n| --- | ---: |\n| R&D \\| 50% | 3 |\n| Other |  |\n\nn = 3\n",
    );
  });
});
