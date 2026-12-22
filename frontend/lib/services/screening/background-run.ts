import {
  endScreeningRun,
  isStopping,
  recordScreeningEvent,
  startScreeningRun,
  type RunKind,
} from "@/lib/screening-runs";
import { countRunOutcome, finishRunRecord, type RunOutcome } from "./run-record";
import { addUsage, type ModelUsage } from "./usage";

/**
 * Works through a list in the server, several items at a time. It goes on when the browser
 * is closed and stops when asked to, after the items in hand. Resolves to how many were
 * handled; an item that fails is the business of `handle`.
 */
export function workInBackground<T>(input: {
  runId: string;
  studyId: string;
  kind: RunKind;
  items: T[];
  idOf: (item: T) => string;
  concurrency: number;
  handle: (item: T) => Promise<void>;
}): Promise<number> {
  const { runId, items } = input;
  // Entered before the first await, so that nobody can start the same work twice
  startScreeningRun(input.studyId, items.map(input.idOf), Date.now(), runId, input.kind);
  const queue = [...items];
  let handled = 0;
  const work = async () => {
    while (queue.length > 0 && !isStopping(runId)) {
      const item = queue.shift()!;
      try {
        await input.handle(item);
      } catch (error) {
        console.error(`[${input.kind}] could not handle an item`, input.idOf(item), error);
      }
      handled++;
      recordScreeningEvent(runId, true);
    }
  };
  return Promise.all(Array.from({ length: Math.max(1, input.concurrency) }, work))
    .then(() => handled)
    .finally(() => endScreeningRun(runId));
}

/** Works through a run's papers and counts every outcome in the run's record. */
export async function runInBackground<T>(input: {
  runId: string;
  studyId: string;
  kind: RunKind;
  papers: T[];
  idOf: (paper: T) => string;
  concurrency: number;
  handle: (paper: T) => Promise<{ outcome: RunOutcome; usage: unknown }>;
}): Promise<void> {
  const { runId, papers, handle, ...rest } = input;
  let usage: ModelUsage[] = [];
  // One write after the other: each stores the total so far, and an earlier total must not
  // arrive after a later one
  let written: Promise<void> = Promise.resolve();
  const handled = await workInBackground({
    ...rest,
    runId,
    items: papers,
    handle: async (paper) => {
      let outcome: RunOutcome = "failed";
      try {
        const result = await handle(paper);
        outcome = result.outcome;
        usage = addUsage(usage, result.usage);
      } catch (error) {
        console.error(`[${input.kind}] paper failed`, { sourceId: input.idOf(paper), error });
      }
      written = written.catch(() => {}).then(() => countRunOutcome(runId, outcome, usage));
      await written;
    },
  });
  await finishRunRecord(runId, handled, papers.length).catch((error) =>
    console.error(`[${input.kind}] could not close the run record`, error),
  );
}
