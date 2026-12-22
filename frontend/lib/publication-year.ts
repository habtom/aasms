/**
 * Publication dates are stored as midnight UTC, and a year alone as 1 January. Reading
 * them in local time would move papers into the year before west of Greenwich, so every
 * year in the app comes from here.
 */
export function publicationYear(date: Date | string | null | undefined): number | null {
  if (!date) return null;
  const year = new Date(date).getUTCFullYear();
  return Number.isFinite(year) ? year : null;
}

/** The date stored for a paper of which only the year is known. */
export const yearAlone = (year: number) => new Date(Date.UTC(year, 0, 1));

/** Reads a date as written in an export or typed in: "2023-03-15", "2023", "15 March 2023". */
export function parsePublicationDate(text: string | null | undefined): Date | null {
  const value = text?.trim();
  if (!value) return null;
  if (/^\d{4}$/.test(value)) return yearAlone(Number(value));
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  // ISO dates are read as UTC, all others in local time
  if (/^\d{4}-\d{2}(-\d{2})?/.test(value)) return parsed;
  return new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
}

/**
 * The date as shown: only the year for 1 January and 31 December, which stand for dates of
 * which no more than the year is known.
 */
export function formatPublicationDate(date: Date | string | null | undefined): string {
  const year = publicationYear(date);
  if (year === null) return "";
  const d = new Date(date as Date | string);
  const day = d.getUTCDate();
  const month = d.getUTCMonth();
  if ((month === 0 && day === 1) || (month === 11 && day === 31)) return String(year);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}
