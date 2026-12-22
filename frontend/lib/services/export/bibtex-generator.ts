import type { Source, VenueType } from "@prisma/client";
import { bibliographyName, familyName } from "@/lib/author-names";
import { latexText } from "@/lib/latex";
import { publicationYear } from "@/lib/publication-year";

type Entry = Pick<Source, "id" | "authors" | "publicationDate" | "bibtex">;

const ENTRY_TYPES: Record<VenueType, string> = {
  JOURNAL: "article",
  PREPRINT_SERVER: "article",
  CONFERENCE: "inproceedings",
  WORKSHOP: "inproceedings",
  SYMPOSIUM: "inproceedings",
  BOOK_CHAPTER: "incollection",
  TECHNICAL_REPORT: "techreport",
  BLOG: "misc",
  OTHER: "misc",
};
const VENUE_FIELDS: Record<string, string> = {
  article: "journal",
  inproceedings: "booktitle",
  incollection: "booktitle",
  techreport: "institution",
  misc: "howpublished",
};

// "@article{key," at the start of an entry that a database delivered
const STORED_KEY = /^(\s*@\w+\s*\{\s*)([^,\s}]*)(\s*,)/;

const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

function ownKey(source: Entry): string {
  const stored = source.bibtex?.match(STORED_KEY)?.[2];
  if (stored) return stored;
  const family = plain(source.authors?.[0] ? familyName(source.authors[0]) : "") || "unknown";
  return `${family}${publicationYear(source.publicationDate) ?? ""}`;
}

/**
 * The key to cite each paper by: the database's own, or family name and year. Papers that
 * would share one get a letter, in the order given, because LaTeX drops the second of two
 * entries with one key.
 */
export function citeKeys(sources: Entry[]): Map<string, string> {
  const taken = new Set<string>();
  const wanted = new Map<string, number>();
  for (const source of sources) {
    const key = ownKey(source).toLowerCase();
    wanted.set(key, (wanted.get(key) ?? 0) + 1);
  }
  const letters = (i: number): string =>
    i < 26 ? String.fromCharCode(97 + i) : letters(Math.floor(i / 26) - 1) + letters(i % 26);
  return new Map(
    sources.map((source) => {
      const own = ownKey(source);
      let key = own;
      if (wanted.get(own.toLowerCase())! > 1) {
        for (let i = 0; key === own || taken.has(key.toLowerCase()); i++) key = own + letters(i);
      }
      taken.add(key.toLowerCase());
      return [source.id, key];
    }),
  );
}

/** One paper as BibTeX: the database's own entry where there is one, else its metadata. */
export function generateBibTeXEntry(source: Source, key = ownKey(source)): string {
  if (source.bibtex?.trim()) {
    return source.bibtex.trim().replace(STORED_KEY, (_, start, __, end) => start + key + end);
  }
  const type = source.venueType ? ENTRY_TYPES[source.venueType] : "article";
  const year = publicationYear(source.publicationDate);
  const fields: [string, string | null | undefined][] = [
    // Braces keep the capitals of names and acronyms
    ["title", source.title && `{${latexText(source.title)}}`],
    ["author", source.authors?.map((a) => latexText(bibliographyName(a))).join(" and ")],
    ["year", year === null ? null : String(year)],
    [VENUE_FIELDS[type], source.venue && latexText(source.venue)],
    ["doi", source.doi],
    ["url", source.doi ? null : source.originalUrl],
    ["abstract", source.abstract && latexText(source.abstract)],
    ["keywords", source.keywords?.map(latexText).join(", ")],
  ];
  return `@${type}{${key},\n${fields
    .filter(([, value]) => value)
    .map(([name, value]) => `  ${name} = {${value}}`)
    .join(",\n")}\n}`;
}

export function generateBibTeXFile(sources: Source[]): string {
  const keys = citeKeys(sources);
  return sources.map((source) => generateBibTeXEntry(source, keys.get(source.id))).join("\n\n");
}
