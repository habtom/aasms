import { placeOf, type PdfPlace } from "@/lib/pdf-places";
import type { Source } from "@/types/source";

/**
 * Whether a source should offer the PDF actions (find, open its page, upload).
 *
 * Sources already screened out never get classified, so chasing their full text
 * is wasted effort — they only keep the delete action.
 */
export function needsPdfAction(source: Source): boolean {
  const excluded = source.finalDecision === "EXCLUDE" || source.status === "EXCLUDED";
  return !source.hasPdf && !excluded;
}

/** Where a person gets its PDF. Free copies that the search could not download count. */
export const pdfPlace = (source: Source): PdfPlace =>
  placeOf({
    ...source,
    openAccessUrls: source.metadataExtension?.pdfRetrieval?.openAccessUrls,
  });
