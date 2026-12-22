import { authorsInText } from "@/lib/author-names";
import { latexText, type TableCell } from "@/lib/latex";
import { publicationYear } from "@/lib/publication-year";

/** What a table needs of a paper to cite it */
export const CITED = {
  id: true,
  title: true,
  authors: true,
  publicationDate: true,
  venue: true,
  doi: true,
  bibtex: true,
} as const;

export interface Cited {
  id: string;
  title: string;
  authors: string[];
  publicationDate: Date | null;
  venue: string | null;
  doi: string | null;
  bibtex: string | null;
}

/** "He et al. 2024", or \cite with the key of the study's BibTeX export. */
export const citation = (
  paper: Cited,
  keys: Map<string, string>,
): Exclude<TableCell, string | number | null | undefined> => {
  const text = `${authorsInText(paper.authors)} ${publicationYear(paper.publicationDate) ?? ""}`;
  return { text: text.trim(), tex: `${latexText(text.trim())}~\\cite{${keys.get(paper.id)}}` };
};
