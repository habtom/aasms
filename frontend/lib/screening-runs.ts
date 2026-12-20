import { randomUUID } from "crypto";

/**
 * The title and abstract screenings running in this server process. A screening goes
 * on when the browser is closed, so this is how the app tells papers that are being
 * screened right now from papers that a stopped screening left behind (the computer
 * slept, a service was restarted, a paper failed).
 */

/** A run with no result for this long is taken to have stalled. */
export const SCREENING_STALL_MS = 10 * 60 * 1000;
/** A waiting paper counts as left behind only once it has not changed for this long. */
export const LEFT_BEHIND_AFTER_MS = 2 * 60 * 1000;

export interface ScreeningRun {
  id: string;
  studyId: string;
  sourceIds: string[];
  total: number;
  done: number;
  startedAt: number;
  lastEventAt: number;
}

// Kept on globalThis so that every route of the server sees the same runs
const store = globalThis as typeof globalThis & {
  __aasmsScreeningRuns?: Map<string, ScreeningRun>;
};
const runs = () => (store.__aasmsScreeningRuns ??= new Map<string, ScreeningRun>());

export function startScreeningRun(
  studyId: string,
  sourceIds: string[],
  now = Date.now(),
  id: string = randomUUID(),
): ScreeningRun {
  const run: ScreeningRun = {
    id,
    studyId,
    sourceIds,
    total: sourceIds.length,
    done: 0,
    startedAt: now,
    lastEventAt: now,
  };
  runs().set(run.id, run);
  return run;
}

/** Notes that the run is alive; `paperDone` when a paper was screened or failed. */
export function recordScreeningEvent(runId: string, paperDone: boolean, now = Date.now()): void {
  const run = runs().get(runId);
  if (!run) return;
  run.lastEventAt = now;
  if (paperDone) run.done += 1;
}

export function endScreeningRun(runId: string): void {
  runs().delete(runId);
}

export function isStalled(run: ScreeningRun, now = Date.now()): boolean {
  return now - run.lastEventAt > SCREENING_STALL_MS;
}

/** Runs of the study that are still producing results. */
export function liveScreeningRuns(studyId: string, now = Date.now()): ScreeningRun[] {
  return [...runs().values()].filter((r) => r.studyId === studyId && !isStalled(r, now));
}

/** Only for tests. */
export function clearScreeningRuns(): void {
  runs().clear();
}

export interface WaitingPaper {
  id: string;
  status: string;
  updatedAt: Date;
  /** Whether the screening stored any result for the paper */
  screened: boolean;
}

/**
 * Papers a stopped screening left behind: still waiting for the title and abstract
 * screening, without any result, not in a live run, and unchanged for a while (so a
 * paper an import has just created is not counted before its screening starts).
 */
export function leftBehind(
  papers: WaitingPaper[],
  live: ScreeningRun[],
  now = Date.now(),
): string[] {
  const inRun = new Set(live.flatMap((r) => r.sourceIds));
  return papers
    .filter(
      (p) =>
        p.status === "ANALYZING_INCLUSION" &&
        !p.screened &&
        !inRun.has(p.id) &&
        now - p.updatedAt.getTime() > LEFT_BEHIND_AFTER_MS,
    )
    .map((p) => p.id);
}
