import type { VenueType } from "@prisma/client";

/**
 * The type of venue a record was published in, from what the database's export says about
 * the record (Scopus: document type; ACM: BibTeX entry type; IEEE: document identifier;
 * Semantic Scholar: publication types) and, for conferences, from the venue's name.
 */
export function venueTypeOf(
  fields: Record<string, unknown> | null | undefined,
  venue: string | null | undefined,
): VenueType | null {
  const name = (venue ?? "").toLowerCase();
  if (/\b(arxiv|biorxiv|medrxiv|ssrn|preprints?)\b/.test(name)) return "PREPRINT_SERVER";

  // Any other CSV: its columns whose name speaks of a type ("publicationTypes")
  const columns = Object.entries((fields?.csv_columns as Record<string, unknown>) ?? {});
  const said = [
    fields?.document_type,
    fields?.entry_type,
    fields?.ieee_id,
    ...columns.filter(([column]) => /type/i.test(column)).map(([, value]) => value),
  ]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();

  let type: VenueType | null = null;
  if (/conference|proceedings/.test(said)) type = "CONFERENCE";
  else if (/book|incollection|chapter/.test(said)) type = "BOOK_CHAPTER";
  else if (/techreport|technical report/.test(said)) type = "TECHNICAL_REPORT";
  else if (/journal|magazine|article|review|short survey|letter|note|editorial/.test(said)) {
    type = "JOURNAL";
  }
  // The name decides between a conference, a symposium and a workshop
  if (type === "CONFERENCE" || (type === null && /\bproceedings\b/.test(name))) {
    if (/\bworkshops?\b/.test(name)) return "WORKSHOP";
    if (/\bsymposi(um|a)\b/.test(name)) return "SYMPOSIUM";
    return "CONFERENCE";
  }
  return type;
}

export const VENUE_TYPE_WORDS: Record<VenueType, string> = {
  JOURNAL: "Journal",
  CONFERENCE: "Conference",
  WORKSHOP: "Workshop",
  SYMPOSIUM: "Symposium",
  BOOK_CHAPTER: "Book chapter",
  PREPRINT_SERVER: "Preprint",
  TECHNICAL_REPORT: "Technical report",
  BLOG: "Blog",
  OTHER: "Other",
};
