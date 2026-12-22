/**
 * Why a person and the tool decided differently on a paper, found out by reading it once
 * more. Each cause asks for something else: another wording, a decision rule for people
 * and tool alike, or nothing but a note.
 */

export type DifferenceCause = "WORDING" | "AMBIGUOUS" | "TOOL" | "PERSON" | "OPEN";

export const DIFFERENCE_CAUSES: Record<DifferenceCause, { label: string; todo: string }> = {
  WORDING: {
    label: "The wording misled the tool",
    todo: "Change the criterion's wording",
  },
  AMBIGUOUS: {
    label: "The criterion can be read both ways",
    todo: "Write a decision rule, for the people too",
  },
  TOOL: {
    label: "The tool was wrong",
    todo: "Nothing to change: count it as an error of the tool",
  },
  PERSON: {
    label: "The person was wrong",
    todo: "Correct the person's decision, and note it",
  },
  OPEN: {
    label: "Title and abstract do not tell",
    todo: "Goes on to the full text",
  },
};

export const isDifferenceCause = (value: unknown): value is DifferenceCause =>
  typeof value === "string" && value in DIFFERENCE_CAUSES;

/** "missed": the person passed the paper on, the tool excluded it. "extra": the reverse. */
export type DifferenceKind = "missed" | "extra";

/** How many differences have each cause; those without one yet under "none". */
export function countCauses(
  differences: { cause: string | null }[],
): { cause: DifferenceCause | "none"; count: number }[] {
  const counts = new Map<DifferenceCause | "none", number>();
  for (const { cause } of differences) {
    const key = isDifferenceCause(cause) ? cause : "none";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const order = [...(Object.keys(DIFFERENCE_CAUSES) as DifferenceCause[]), "none" as const];
  return order.flatMap((cause) =>
    counts.has(cause) ? [{ cause, count: counts.get(cause)! }] : [],
  );
}
