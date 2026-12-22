import { prisma } from "@/lib/db";
import { latexText } from "@/lib/latex";
import { publicationYear } from "@/lib/publication-year";
import { toCsv } from "@/lib/services/export/csv";
import { citationMatrix } from "@/lib/snowballing";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import { citationLinks } from "./overview";

/** The citation matrix of the included papers, with a short name for each (Wohlin, 4.8). */
export async function studyMatrix(studyId: string) {
  const [papers, links] = await Promise.all([
    prisma.source.findMany({
      where: { studyId, ...INCLUDED_WHERE },
      select: { id: true, title: true, publicationDate: true, doi: true },
    }),
    citationLinks(studyId),
  ]);
  const doi = new Map(papers.map((p) => [p.id, p.doi]));
  const matrix = citationMatrix(
    papers.map((p) => ({ id: p.id, title: p.title, year: publicationYear(p.publicationDate) })),
    links,
  );
  return { ...matrix, papers: matrix.papers.map((p) => ({ ...p, doi: doi.get(p.id) ?? null })) };
}
export type StudyMatrix = Awaited<ReturnType<typeof studyMatrix>>;

/** A row cites the papers whose columns hold an X; "n/a" marks those that came later. */
export function matrixCsv(matrix: StudyMatrix): string {
  return toCsv(
    ["paper", "title", "year", "doi", ...matrix.papers.map((p) => p.label)],
    matrix.papers.map((p, i) => [
      p.label,
      p.title,
      p.year,
      p.doi,
      ...matrix.cells[i].map((c) => (c === "-" ? "n/a" : c)),
    ]),
  );
}

/** The matrix for the paper, with its papers listed below it. */
export function matrixLatex(matrix: StudyMatrix): string {
  const labels = matrix.papers.map((p) => p.label.slice(1));
  return [
    "% Needs \\usepackage{booktabs}",
    "\\begin{table}",
    "\\caption{Citation matrix of the included papers: the paper of a row cites those marked",
    "with X; a dash marks papers that appeared later and could not be cited.}",
    "\\label{tab:citation-matrix}",
    "\\centering\\setlength{\\tabcolsep}{2pt}\\scriptsize",
    `\\begin{tabular}{l*{${labels.length}}{c}}`,
    "\\toprule",
    ` & ${labels.join(" & ")} \\\\`,
    "\\midrule",
    ...matrix.cells.map(
      (row, i) => `${labels[i]} & ${row.map((c) => (c === "-" ? "--" : c)).join(" & ")} \\\\`,
    ),
    "\\bottomrule",
    "\\end{tabular}",
    "\\end{table}",
    "",
    ...matrix.papers.map((p) => `% ${p.label}: ${latexText(p.title)} (${p.year ?? "n.d."})`),
    "",
  ].join("\n");
}
