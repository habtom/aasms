/** Small helpers of the reading desk: where to go next, and how long it takes. */
import type { HumanDecision } from "@/lib/evaluation";

export interface ReadingPaper {
  id: string;
  decision: HumanDecision | null;
  reason: string | null;
  note: string | null;
  seconds?: number | null;
}

/** The first paper without a decision after `from`, then from the start; null when none is left. */
export function nextOpen(papers: ReadingPaper[], from = -1): number | null {
  for (let step = 1; step <= papers.length; step++) {
    const i = (from + step) % papers.length;
    if (papers[i] && !papers[i].decision) return i;
  }
  return null;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** "about 25 min left", from the median time of the papers read so far; null too early. */
export function timeLeft(papers: ReadingPaper[]): string | null {
  const times = papers.flatMap((p) => (p.decision && p.seconds ? [p.seconds] : []));
  const typical = times.length >= 3 ? median(times) : null;
  if (typical === null) return null;
  const minutes = (typical * papers.filter((p) => !p.decision).length) / 60;
  if (minutes <= 0) return null;
  if (minutes < 1) return "under a minute left";
  if (minutes < 90) return `about ${Math.round(minutes)} min left`;
  return `about ${(minutes / 60).toFixed(1)} hours left`;
}

export const DECISION_WORD: Record<HumanDecision, string> = {
  INCLUDE: "Include",
  UNCERTAIN: "Uncertain",
  EXCLUDE: "Exclude",
};
