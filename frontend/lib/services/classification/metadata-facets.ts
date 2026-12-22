import type { Source } from "@prisma/client";
import { publicationYear } from "@/lib/publication-year";
import { venueTypeOf, VENUE_TYPE_WORDS } from "@/lib/venue-type";
import type { ServiceResult } from "./types";
import type { SchemeFacet } from "./scheme";

type Record_ = Pick<Source, "publicationDate" | "venue" | "venueType" | "metadataExtension">;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    // "Journals" and "Journal papers" are the category for a journal too
    .replace(/\b(papers?|articles?|proceedings|servers?)\b/g, "")
    .replace(/s\b/g, "")
    .trim();

/** Whether a category such as "2024", "2020-2022", "until 2019" or "since 2023" holds a year. */
export function yearInCategory(year: number, name: string): boolean {
  const years = (name.match(/\b(?:19|20)\d{2}\b/g) ?? []).map(Number);
  if (years.length === 0) return false;
  if (years.length >= 2) return year >= Math.min(...years) && year <= Math.max(...years);
  const word = name.toLowerCase();
  if (/\bbefore\b|</.test(word)) return year < years[0];
  if (/\b(until|up to|to|and earlier|or earlier)\b|≤/.test(word)) return year <= years[0];
  if (/\bafter\b|>/.test(word)) return year > years[0];
  if (/\b(since|from|and later|or later|onwards?)\b|≥|\+/.test(word)) return year >= years[0];
  return year === years[0];
}

/** The value of the record that a facet is bound to, in words; null when it is missing. */
export function metadataValue(facet: SchemeFacet, source: Record_): string | null {
  switch (facet.metadataField) {
    case "publicationDate": {
      const year = publicationYear(source.publicationDate);
      if (year === null) return null;
      if (facet.metadataTransform === "month") {
        return MONTHS[new Date(source.publicationDate!).getUTCMonth()];
      }
      return String(year);
    }
    case "venueType": {
      const fields = (source.metadataExtension as { database_specific?: object } | null)
        ?.database_specific as Record<string, unknown> | undefined;
      const type = source.venueType ?? venueTypeOf(fields, source.venue);
      return type ? VENUE_TYPE_WORDS[type] : null;
    }
    case "venue":
      return source.venue?.trim() || null;
    default:
      return null;
  }
}

/**
 * The result of a facet that is bound to a field of the record. No model is asked: the
 * value either fits a category by its name (a year also by a range), or a person decides.
 */
export function metadataResult(facet: SchemeFacet, source: Record_): ServiceResult {
  const value = metadataValue(facet, source);
  const category =
    value === null
      ? undefined
      : facet.categories.find((c) =>
          facet.metadataField === "publicationDate" && facet.metadataTransform !== "month"
            ? yearInCategory(Number(value), c.name)
            : plain(c.name) === plain(value),
        );
  const base = {
    facetId: facet.id,
    facetName: facet.name,
    categoryIds: [],
    keywords: [],
    quote: "",
    quoteFound: null,
    suggestion: "",
    confidence: 1,
    basis: "METADATA" as const,
    models: [],
    answers: [],
    conditions: [],
  };
  if (value === null) {
    return {
      ...base,
      outcome: "UNCLEAR",
      reasoning: "The record has no value.",
      review: "unclear",
    };
  }
  if (!category) {
    return {
      ...base,
      outcome: "NONE_FITS",
      reasoning: `The record says "${value}".`,
      suggestion: value,
      review: "not_in_scheme",
    };
  }
  return {
    ...base,
    outcome: "ASSIGNED",
    categoryIds: [category.id],
    reasoning: `The record says "${value}".`,
    review: null,
  };
}
