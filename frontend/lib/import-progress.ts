/**
 * A short note on the papers of an import that were not screened at all, or null when
 * there are none. (Papers left to a person have their own count.)
 */
export function screeningIssuesNote(progress: { errors: number }): string | null {
  if (progress.errors <= 0) return null;
  const papers = progress.errors === 1 ? "1 paper" : `${progress.errors} papers`;
  return `${papers} could not be screened. The Sources page offers to screen them again.`;
}

/** The papers without a verdict: those a screening that ended early did not reach or judge. */
export function unjudged(progress: {
  total: number;
  included: number;
  excluded: number;
  needsReview: number;
}): number {
  return progress.total - progress.included - progress.excluded - progress.needsReview;
}
