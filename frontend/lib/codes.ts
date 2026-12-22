/**
 * The concepts found in papers are the codes of an open coding. Two spellings of the same
 * words are one code: case, accents, hyphens and spacing do not matter.
 */
export function codeKey(keyword: string): string {
  return keyword
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212_/-]+/g, " ")
    .replace(/[^\p{L}\p{N}+#.& ]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "");
}

/** The spelling to show for a code: the one most papers use, then the shortest. */
export function commonSpelling(spellings: string[]): string {
  const counts = new Map<string, number>();
  for (const spelling of spellings) counts.set(spelling, (counts.get(spelling) ?? 0) + 1);
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]),
  )[0][0];
}
