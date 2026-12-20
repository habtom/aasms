/** A status as people read it: NEEDS_REVIEW becomes "Needs review". */
export function statusLabel(status: string): string {
  const words = status.toLowerCase().split("_").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const VERDICT_TEXT: Record<string, string> = {
  INCLUDE: "kept by the tool",
  EXCLUDE: "excluded by the tool",
  REVIEW: "left for review by the tool (a vote failed or the votes were tied)",
};

/**
 * One line on who decided what: the title and abstract screening's verdict and the
 * latest status a person set. Null when neither is known.
 */
export function screeningProvenance(
  screeningVerdict: string | null | undefined,
  lastPersonDecision:
    | { toStatus: string; createdAt: string | Date; decidedByName?: string | null }
    | null
    | undefined,
): string | null {
  const parts: string[] = [];
  if (screeningVerdict && VERDICT_TEXT[screeningVerdict]) {
    parts.push(`Title and abstract screening: ${VERDICT_TEXT[screeningVerdict]}.`);
  }
  if (lastPersonDecision) {
    const date = new Date(lastPersonDecision.createdAt).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const who = lastPersonDecision.decidedByName || "A person";
    parts.push(`${who} set the status to ${statusLabel(lastPersonDecision.toStatus)} on ${date}.`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
