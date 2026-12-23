/**
 * What the search in the texts answers, as the pages show it. Nothing here asks the
 * database: it runs in the browser too.
 */

export interface FoundPaper {
  id: string;
  /** What is kept of it for the search besides its record: the text of its PDF, of its web page, or nothing */
  text: "pdf" | "page" | null;
  /** Pages of its PDF, or parts of its web page, on which any of the words stands */
  pages: number;
  /** Its record holds any of them: title, abstract, venue, authors, keywords */
  inRecord: boolean;
}

/** The answer to a search: null papers when nothing of the query is left to search for. */
export interface SearchAnswer {
  papers: FoundPaper[] | null;
  /** What was typed and is not searched: words too common to be kept, signs */
  ignored: string[];
  /** Whether there is anything to mark: not when the query only excludes */
  marks: boolean;
}

/** Where the words stand in a paper: a piece of a page, with the words marked. */
export interface Passage {
  /** What the piece is from: the paper's PDF, its stored web page, or the abstract of its record */
  from: "pdf" | "page" | "abstract";
  /** The page of the PDF or the part of the web page, from 1; null for the abstract */
  page: number | null;
  /** The piece, cut out of its page, with MARK_START and MARK_END around each word found */
  text: string;
}

// Two control characters, which no kept text holds (see `tidy`)
export const MARK_START = "\u0002";
export const MARK_END = "\u0003";
/** As many pieces of a paper's text are shown; the pages with the most of the words first */
export const PASSAGES_PER_PAPER = 3;
/** Papers asked about at a time: those on one page of the table */
export const PAPERS_AT_A_TIME = 100;

/** A passage in pieces: what was found, and what stands between. */
export function inPieces(text: string): { text: string; found: boolean }[] {
  const pieces: { text: string; found: boolean }[] = [];
  for (const [index, part] of text.split(MARK_START).entries()) {
    if (index === 0) {
      if (part) pieces.push({ text: part, found: false });
      continue;
    }
    const end = part.indexOf(MARK_END);
    const found = end < 0 ? part : part.slice(0, end);
    const after = end < 0 ? "" : part.slice(end + 1);
    if (found) pieces.push({ text: found, found: true });
    if (after) pieces.push({ text: after, found: false });
  }
  return pieces;
}

/** Where the words of a search stand in a paper, in a few words. Empty when the query only excludes. */
export function whereFound(paper: FoundPaper): string {
  if (paper.pages === 0) {
    return paper.inRecord
      ? "In its record (title, abstract, authors, keywords or venue), not in a stored text"
      : "";
  }
  const one = paper.pages === 1;
  const places =
    paper.text === "page"
      ? `In ${paper.pages} ${one ? "part" : "parts"} of its web page`
      : `On ${paper.pages} ${one ? "page" : "pages"} of its PDF`;
  return paper.inRecord ? `${places}, and in its record` : places;
}

/** Where a passage is from, in a few letters: "p. 7", "part 2", "abstract". */
export const placeOf = (passage: Passage) =>
  passage.from === "abstract"
    ? "abstract"
    : passage.from === "pdf"
      ? `p. ${passage.page}`
      : `part ${passage.page}`;
