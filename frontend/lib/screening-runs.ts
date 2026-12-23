import { randomUUID } from "crypto";

/**
 * The screenings, classifications and look-ups running in this server process. They go
 * on when the browser is closed, so this is how the app tells papers that are being
 * screened right now from papers that a stopped screening left behind (the computer
 * slept, a service was restarted, a paper failed).
 */

/** A run with no result for this long is taken to have stalled. */
export const SCREENING_STALL_MS = 10 * 60 * 1000;
/** A waiting paper counts as left behind only once it has not changed for this long. */
export const LEFT_BEHIND_AFTER_MS = 2 * 60 * 1000;

/**
 * Three kinds that ask models, the look-up of references and citations, that of PDFs, and
 * the reading of the papers' texts for the search.
 */
export type RunKind =
  | "screening"
  | "full_text"
  | "classification"
  | "snowballing"
  | "pdfs"
  | "texts";

export interface ScreeningRun {
  id: string;
  studyId: string;
  kind: RunKind;
  sourceIds: string[];
  total: number;
  done: number;
  startedAt: number;
  lastEventAt: number;
  /** Somebody asked it to stop: it finishes the papers in hand and takes no more */
  stopping: boolean;
}

// Kept on globalThis so that every route of the server sees the same runs
const store = globalThis as typeof globalThis & {
  __aasmsScreeningRuns?: Map<string, ScreeningRun>;
  __aasmsRunsStarting?: Set<string>;
};
const runs = () => (store.__aasmsScreeningRuns ??= new Map<string, ScreeningRun>());
const starting = () => (store.__aasmsRunsStarting ??= new Set<string>());

/**
 * Claims the place of the one run of a kind that a study may have at a time, while the
 * run is being set up. Returns how to give it back, or null when there is one already:
 * a second click, or another person.
 */
export function reserveRun(studyId: string, kind: RunKind): (() => void) | null {
  const key = `${studyId}|${kind}`;
  if (starting().has(key) || liveScreeningRuns(studyId, Date.now(), kind).length > 0) return null;
  starting().add(key);
  return () => starting().delete(key);
}

export function startScreeningRun(
  studyId: string,
  sourceIds: string[],
  now = Date.now(),
  id: string = randomUUID(),
  kind: RunKind = "screening",
): ScreeningRun {
  const run: ScreeningRun = {
    id,
    studyId,
    kind,
    sourceIds,
    total: sourceIds.length,
    done: 0,
    startedAt: now,
    lastEventAt: now,
    stopping: false,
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

/** Runs of the study that are still producing results, of one kind or of all. */
export function liveScreeningRuns(
  studyId: string,
  now = Date.now(),
  kind?: RunKind,
): ScreeningRun[] {
  return [...runs().values()].filter(
    (r) => r.studyId === studyId && !isStalled(r, now) && (!kind || r.kind === kind),
  );
}

/** Asks a run to stop. False when it is not running here. */
export function requestStop(studyId: string, runId: string): boolean {
  const run = runs().get(runId);
  if (!run || run.studyId !== studyId) return false;
  run.stopping = true;
  return true;
}

export const isStopping = (runId: string) => runs().get(runId)?.stopping ?? false;

/** Only for tests. */
export function clearScreeningRuns(): void {
  runs().clear();
  starting().clear();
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
 * paper an import has just created is not counted before its screening starts). A paper
 * that was there when the last run started, which has ended, has waited long enough.
 */
export function leftBehind(
  papers: WaitingPaper[],
  live: ScreeningRun[],
  now = Date.now(),
  lastRunStarted?: Date,
): string[] {
  const inRun = new Set(live.flatMap((r) => r.sourceIds));
  return papers
    .filter(
      (p) =>
        p.status === "ANALYZING_INCLUSION" &&
        !p.screened &&
        !inRun.has(p.id) &&
        (now - p.updatedAt.getTime() > LEFT_BEHIND_AFTER_MS ||
          (lastRunStarted !== undefined && p.updatedAt < lastRunStarted)),
    )
    .map((p) => p.id);
}
