/**
 * Author names as the databases write them: "Huang, Yiheng", "Z. He" and, in exports of
 * Scopus, "Grosvenor A.", which a bibliography would take for a Mr. A.
 */

const INITIALS = /^(?:\p{Lu}\p{Ll}?\.-?)+$/u;

/** The name with the family name first and a comma, or as it was when that is not clear. */
export function bibliographyName(name: string): string {
  const flat = name.replace(/\s+/g, " ").trim();
  if (flat.includes(",")) return flat;
  const words = flat.split(" ");
  let family = words.length;
  while (family > 0 && INITIALS.test(words[family - 1])) family--;
  return family === 0 || family === words.length || INITIALS.test(words[0])
    ? flat
    : `${words.slice(0, family).join(" ")}, ${words.slice(family).join(" ")}`;
}

export function familyName(name: string): string {
  const written = bibliographyName(name);
  return written.includes(",") ? written.split(",")[0].trim() : (written.split(" ").at(-1) ?? "");
}

/** "Huang, Yang, He et al.": the first authors by family name, for a line in a list. */
export const authorLine = (authors: string[], most = 3): string =>
  authors.slice(0, most).map(familyName).filter(Boolean).join(", ") +
  (authors.length > most ? " et al." : "");

/** "Huang et al.", "Huang and Yang" or "Huang": how a text names a paper's authors. */
export function authorsInText(authors: string[]): string {
  const names = authors.map(familyName).filter(Boolean);
  if (names.length === 0) return "Unknown";
  if (names.length === 1) return names[0];
  return names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} et al.`;
}
