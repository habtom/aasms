/**
 * Duplicate detection for imports.
 *
 * Two records are the same paper when their DOIs match. Without a DOI on both sides,
 * they are the same paper when their titles match after normalising case, spacing and
 * punctuation, unless both have a year and the years differ. Two records with
 * different DOIs are never the same paper, even with the same title (a conference
 * paper and its journal version, for example).
 */

const DOI_PREFIX = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i;
const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/i;

/** The lower-case bare DOI, or null when the value is empty or no DOI ("nan" included). */
export function normalizeDoi(doi: string | null | undefined): string | null {
  const bare = (doi ?? "").trim().replace(DOI_PREFIX, "");
  return DOI_PATTERN.test(bare) ? bare.toLowerCase() : null;
}

/** The title in lower case, letters and digits only, single spaces. */
export function normalizeTitle(title: string | null | undefined): string {
  return (title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export interface ImportRecord {
  doi: string | null | undefined;
  title: string | null | undefined;
  year: number | null | undefined;
}

interface IndexedRecord<T> {
  item: T;
  doi: string | null;
  title: string;
  year: number | null;
}

/** Finds the earlier record that a new one duplicates, among existing and newly added ones. */
export class DuplicateIndex<T> {
  private byDoi = new Map<string, IndexedRecord<T>>();
  private byTitle = new Map<string, IndexedRecord<T>[]>();

  constructor(entries: { record: ImportRecord; item: T }[] = []) {
    for (const { record, item } of entries) this.add(record, item);
  }

  add(record: ImportRecord, item: T) {
    const indexed: IndexedRecord<T> = {
      item,
      doi: normalizeDoi(record.doi),
      title: normalizeTitle(record.title),
      year: record.year ?? null,
    };
    if (indexed.doi && !this.byDoi.has(indexed.doi)) this.byDoi.set(indexed.doi, indexed);
    if (indexed.title) {
      const sameTitle = this.byTitle.get(indexed.title) ?? [];
      sameTitle.push(indexed);
      this.byTitle.set(indexed.title, sameTitle);
    }
  }

  find(record: ImportRecord): T | null {
    const doi = normalizeDoi(record.doi);
    if (doi) {
      const sameDoi = this.byDoi.get(doi);
      if (sameDoi) return sameDoi.item;
    }

    const title = normalizeTitle(record.title);
    if (!title) return null;
    const year = record.year ?? null;
    for (const candidate of this.byTitle.get(title) ?? []) {
      if (doi && candidate.doi) continue; // both have DOIs, and they differ
      if (year !== null && candidate.year !== null && year !== candidate.year) continue;
      return candidate.item;
    }
    return null;
  }
}
