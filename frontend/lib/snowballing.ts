/**
 * Snowballing after Wohlin (2014), "Guidelines for snowballing in systematic literature
 * studies": the rules and words that the pages and the server share.
 */
import { normalizeDoi, normalizeTitle } from "@/lib/import-duplicates";

export type LeftOutReason = "year" | "language" | "type" | "retracted" | "seen" | "title";

/** Why a paper was left out on its record; anything else a person wrote stands as it is. */
export const LEFT_OUT_WORDS: Record<LeftOutReason, string> = {
  year: "Published outside the years of the study",
  language: "Written in another language",
  type: "Not a kind of publication the study takes",
  retracted: "Retracted",
  seen: "Left out in an earlier round",
  title: "Off topic by its title",
};
export const leftOutWords = (reason: string | null) =>
  reason ? (LEFT_OUT_WORDS[reason as LeftOutReason] ?? reason) : "";

// arXiv, bioRxiv and medRxiv, Research Square, SSRN, Preprints.org, TechRxiv
const PREPRINT_DOI = /^10\.(48550|1101|21203|2139|20944|36227)\//;
// A shorter title may belong to many papers ("Introduction", "Editorial")
const TELLING_TITLE = 20;

export interface WorkRecord {
  title: string | null;
  doi: string | null;
  year: number | null;
}

/**
 * Finds the paper a record is about among papers known already: by DOI, or by its title
 * when the DOIs do not say otherwise. Unlike for imports, a preprint and its published
 * version count as one paper, because reference lists name now the one, now the other.
 */
export class WorkIndex<T> {
  private byDoi = new Map<string, T>();
  private byTitle = new Map<string, { item: T; doi: string | null; year: number | null }[]>();

  constructor(entries: { record: WorkRecord; item: T }[] = []) {
    for (const { record, item } of entries) this.add(record, item);
  }

  add(record: WorkRecord, item: T) {
    const doi = normalizeDoi(record.doi);
    if (doi && !this.byDoi.has(doi)) this.byDoi.set(doi, item);
    const title = normalizeTitle(record.title);
    if (title.length < TELLING_TITLE) return;
    const namesakes = this.byTitle.get(title) ?? [];
    namesakes.push({ item, doi, year: record.year });
    this.byTitle.set(title, namesakes);
  }

  find(record: WorkRecord): T | null {
    const doi = normalizeDoi(record.doi);
    const same = doi ? this.byDoi.get(doi) : undefined;
    if (same !== undefined) return same;
    for (const known of this.byTitle.get(normalizeTitle(record.title)) ?? []) {
      const published =
        doi && known.doi && !PREPRINT_DOI.test(doi) && !PREPRINT_DOI.test(known.doi);
      if (published) continue; // a conference paper and its journal version, for example
      if (record.year && known.year && Math.abs(record.year - known.year) > 2) continue;
      return known.item;
    }
    return null;
  }
}

/** Included papers for each paper examined, as Wohlin reports it; null without any. */
export const efficiency = (included: number, examined: number) =>
  examined > 0 ? included / examined : null;

export interface MatrixPaper {
  id: string;
  title: string;
  year: number | null;
}

export interface CitationMatrix {
  /** In the order of publication, so that a paper can only cite those before it */
  papers: (MatrixPaper & { label: string })[];
  /** cells[i][j]: paper i cites paper j ("X"), could not have ("-"), or does not ("") */
  cells: ("X" | "-" | "")[][];
  citations: number;
  /** Pairs in which the one could have cited the other */
  possible: number;
  /**
   * Papers that are connected by citations, whichever way they go. Several groups mean
   * that there may be further ones nobody has found (Wohlin 2014, Sections 3.1 and 4.9).
   */
  groups: string[][];
}

/** Which papers cite which. `citations` are pairs of ids: the citing one, the cited one. */
export function citationMatrix(
  papers: MatrixPaper[],
  citations: [citing: string, cited: string][],
): CitationMatrix {
  const sorted = [...papers].sort(
    (a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.title.localeCompare(b.title),
  );
  const at = new Map(sorted.map((p, i) => [p.id, i]));
  const cites = new Set<string>();
  const group = sorted.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  for (const [citing, cited] of citations) {
    const [i, j] = [at.get(citing), at.get(cited)];
    if (i === undefined || j === undefined || i === j) continue;
    cites.add(`${i}|${j}`);
    group[root(i)] = root(j);
  }
  let possible = 0;
  const cells = sorted.map((citing, i) =>
    sorted.map((cited, j) => {
      if (i === j) return "" as const;
      if (cites.has(`${i}|${j}`)) {
        possible++;
        return "X" as const;
      }
      if (citing.year !== null && cited.year !== null && citing.year < cited.year) {
        return "-" as const;
      }
      possible++;
      return "" as const;
    }),
  );
  const groups = new Map<number, string[]>();
  sorted.forEach((p, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), p.id]));
  return {
    papers: sorted.map((p, i) => ({ ...p, label: `P${i + 1}` })),
    cells,
    citations: cites.size,
    possible,
    groups: [...groups.values()].sort((a, b) => b.length - a.length),
  };
}
