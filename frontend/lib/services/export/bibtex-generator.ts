import type { Source, VenueType } from "@prisma/client";
import { bibliographyName, familyName } from "@/lib/author-names";
import { prisma } from "@/lib/db";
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

const letters = (i: number): string =>
  i < 26 ? String.fromCharCode(97 + i) : letters(Math.floor(i / 26) - 1) + letters(i % 26);

/**
 * The key to cite each paper by: the database's own, or family name and year. Of papers that
 * would share one, the first keeps it and the others get a letter: he2024, he2024b. In the
 * order in which papers came into a study, keys therefore stay when papers are added.
 */
export function citeKeys(sources: Entry[]): Map<string, string> {
  const taken = new Set<string>();
  return new Map(
    sources.map((source) => {
      const own = ownKey(source);
      let key = own;
      for (let i = 1; taken.has(key.toLowerCase()); i++) key = own + letters(i);
      taken.add(key.toLowerCase());
      return [source.id, key];
    }),
  );
}

/**
 * The keys of all papers of a study. Everything that cites or lists papers takes them from
 * here, whichever papers it holds: a key worked out for a part of the study could name
 * another paper in the file of references.
 */
export async function studyCiteKeys(studyId: string): Promise<Map<string, string>> {
  return citeKeys(
    await prisma.source.findMany({
      where: { studyId },
      orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
      select: { id: true, authors: true, publicationDate: true, bibtex: true },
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

/** A stored entry without some of its fields. The braces within a value are always balanced. */
export function withoutFields(bibtex: string, fields: string[]): string {
  const next = new RegExp(`,\\s*(?:${fields.join("|")})\\s*=\\s*`, "i");
  let entry = bibtex;
  for (let found = next.exec(entry); found; found = next.exec(entry)) {
    let end = found.index + found[0].length;
    const quoted = entry[end] === '"';
    if (quoted) end++;
    for (let depth = 0; end < entry.length; end++) {
      if (quoted && depth === 0 && entry[end] === '"') {
        end++;
        break;
      }
      if (entry[end] === "{") depth++;
      // The comma before the next field, or the brace that ends the entry
      if (!quoted && depth === 0 && /[,}]/.test(entry[end])) break;
      if (entry[end] === "}") depth--;
    }
    entry = entry.slice(0, found.index) + entry.slice(end);
  }
  return entry;
}

/** Papers as a file of references, under the keys of their study. */
export function generateBibTeXFile(sources: Source[], keys: Map<string, string>): string {
  return sources.map((source) => generateBibTeXEntry(source, keys.get(source.id))).join("\n\n");
}
