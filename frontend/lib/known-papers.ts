/**
 * The search check: papers known to be relevant before the search (a quasi-gold
 * standard, e.g. from earlier reviews, a seed set or experts) looked for among the
 * study's papers. Found papers measure the search's recall; what the screening
 * decided on them shows whether it kept the papers that matter.
 */
import { normalizeDoi, normalizeTitle } from "@/lib/import-duplicates";
import { wilson, type Rate } from "@/lib/evaluation";

export interface KnownPaperInput {
  title: string;
  doi: string | null;
  year: number | null;
  note: string | null;
}

export interface KnownPaperColumns {
  title: number;
  doi: number;
  year: number;
  note: number;
}

const TITLE_NAMES = ["title", "document title", "paper title", "titel"];
const DOI_NAMES = ["doi"];
const YEAR_NAMES = ["year", "publication year", "pub year", "jahr"];
const NOTE_NAMES = ["note", "notes", "source", "origin", "comment", "found in"];

/** Finds the columns by their header; -1 for a column that is missing. */
export function findKnownPaperColumns(header: string[]): KnownPaperColumns | { error: string } {
  const names = header.map((h) => h.trim().toLowerCase());
  const find = (options: string[]) => names.findIndex((n) => options.includes(n));
  const columns = {
    title: find(TITLE_NAMES),
    doi: find(DOI_NAMES),
    year: find(YEAR_NAMES),
    note: find(NOTE_NAMES),
  };
  if (columns.title < 0 && columns.doi < 0) {
    return { error: 'The file has no "Title" or "DOI" column to find the papers by.' };
  }
  return columns;
}

/** The known papers of a sheet; rows without a title or a DOI are skipped. */
export function parseKnownPapers(
  rows: string[][],
  columns: KnownPaperColumns,
): { papers: KnownPaperInput[]; skipped: number[]; repeated: number } {
  const papers: KnownPaperInput[] = [];
  const skipped: number[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  rows.forEach((row, i) => {
    const cell = (index: number) => (index >= 0 ? (row[index] ?? "").trim() : "");
    const title = cell(columns.title).replace(/\s+/g, " ");
    const doi = normalizeDoi(cell(columns.doi));
    if (!title && !doi) {
      // A blank line says nothing; a line with other cells but no title or DOI is skipped
      if (row.some((c) => c.trim())) skipped.push(i + 2);
      return;
    }
    const key = doi ?? `title:${normalizeTitle(title)}`;
    if (seen.has(key)) {
      repeated++;
      return;
    }
    seen.add(key);
    const year = Number.parseInt(cell(columns.year), 10);
    papers.push({
      title,
      doi,
      year: Number.isFinite(year) && year > 1000 && year < 3000 ? year : null,
      note: cell(columns.note) || null,
    });
  });
  return { papers, skipped, repeated };
}

export interface MatchablePaper {
  id: string;
  doi: string | null;
  title: string;
}

export type KnownMatch =
  | { how: "doi" | "title" | "title start"; sourceId: string }
  | { how: "ambiguous"; candidates: number }
  | { how: "none" };

// Titles this long or longer may match by their start (a subtitle left out or added)
const MIN_TITLE_START = 25;

/**
 * Finds each known paper among the study's papers: by DOI first, then by title
 * (accents, case and punctuation ignored), then by the start of the title when one
 * title is the other plus a subtitle. A title that fits several papers is ambiguous.
 */
export function matchKnownPapers(
  known: { id: string; title: string; doi: string | null }[],
  papers: MatchablePaper[],
): Map<string, KnownMatch> {
  const byDoi = new Map<string, string[]>();
  const byTitle = new Map<string, string[]>();
  const titles: { id: string; title: string }[] = [];
  for (const paper of papers) {
    const doi = normalizeDoi(paper.doi);
    if (doi) byDoi.set(doi, [...(byDoi.get(doi) ?? []), paper.id]);
    const title = normalizeTitle(paper.title);
    if (title) {
      byTitle.set(title, [...(byTitle.get(title) ?? []), paper.id]);
      titles.push({ id: paper.id, title });
    }
  }

  const found = (how: "doi" | "title" | "title start", ids: string[]): KnownMatch =>
    ids.length === 1 ? { how, sourceId: ids[0] } : { how: "ambiguous", candidates: ids.length };

  const result = new Map<string, KnownMatch>();
  for (const paper of known) {
    const doi = normalizeDoi(paper.doi);
    const doiIds = doi ? byDoi.get(doi) : undefined;
    if (doiIds?.length) {
      result.set(paper.id, found("doi", doiIds));
      continue;
    }
    const title = normalizeTitle(paper.title);
    const titleIds = title ? byTitle.get(title) : undefined;
    if (titleIds?.length) {
      result.set(paper.id, found("title", titleIds));
      continue;
    }
    if (title.length >= MIN_TITLE_START) {
      const starts = titles.filter(
        (t) =>
          t.title.length >= MIN_TITLE_START &&
          (t.title.startsWith(`${title} `) || title.startsWith(`${t.title} `)),
      );
      if (starts.length > 0) {
        result.set(paper.id, found("title start", [...new Set(starts.map((t) => t.id))]));
        continue;
      }
    }
    result.set(paper.id, { how: "none" });
  }
  return result;
}

export type ScreeningVerdict = "INCLUDE" | "EXCLUDE" | "REVIEW";

export interface FoundPaperState {
  screeningVerdict: string | null;
  status: string;
  finalDecision: string | null;
}

/** Where a found paper stands now: kept, excluded, or still open. */
export function standing(paper: FoundPaperState): "included" | "excluded" | "open" {
  if (paper.status === "EXCLUDED" || paper.finalDecision === "EXCLUDE") return "excluded";
  if (
    paper.finalDecision === "INCLUDE" ||
    paper.status === "CLASSIFIED" ||
    paper.status === "ANALYZING_CLASSIFICATION"
  ) {
    return "included";
  }
  return "open";
}

export interface SearchCheckSummary {
  known: number;
  found: number;
  /** Found by the search, with its 95% interval */
  foundRate: Rate | null;
  /** Not found, or found more than once by title */
  missed: number;
  ambiguous: number;
  /** What the title and abstract screening decided on the found papers */
  screening: { kept: number; review: number; excluded: number; notScreened: number };
  /** Kept or left for review by the screening, with its 95% interval */
  passedOnRate: Rate | null;
  /** Where the found papers stand now */
  now: { included: number; excluded: number; open: number };
}

export function summarizeSearchCheck(
  matches: KnownMatch[],
  found: FoundPaperState[],
): SearchCheckSummary {
  const screening = { kept: 0, review: 0, excluded: 0, notScreened: 0 };
  const now = { included: 0, excluded: 0, open: 0 };
  for (const paper of found) {
    if (paper.screeningVerdict === "INCLUDE") screening.kept++;
    else if (paper.screeningVerdict === "REVIEW") screening.review++;
    else if (paper.screeningVerdict === "EXCLUDE") screening.excluded++;
    else screening.notScreened++;
    now[standing(paper)]++;
  }
  const screened = screening.kept + screening.review + screening.excluded;
  return {
    known: matches.length,
    found: found.length,
    foundRate: wilson(found.length, matches.length),
    missed: matches.filter((m) => m.how === "none").length,
    ambiguous: matches.filter((m) => m.how === "ambiguous").length,
    screening,
    passedOnRate: wilson(screening.kept + screening.review, screened),
    now,
  };
}
