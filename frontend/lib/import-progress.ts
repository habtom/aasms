/**
 * A short note on the papers of an import that the screening did not settle, or null
 * when there are none. Papers to review are kept for a person to decide; papers that
 * failed were not screened at all.
 */
export function screeningIssuesNote(progress: {
  needsReview: number;
  errors: number;
}): string | null {
  const parts: string[] = [];
  if (progress.needsReview > 0) {
    const verb = progress.needsReview === 1 ? "needs" : "need";
    parts.push(`${progress.needsReview} ${verb} review (a vote failed or the votes were tied)`);
  }
  if (progress.errors > 0) {
    parts.push(`${progress.errors} could not be screened`);
  }
  return parts.length > 0 ? parts.join("; ") : null;
}
