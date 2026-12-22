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
 * Works through a run's papers in the server, several at a time. It goes on when the
 * browser is closed, counts every outcome in the run's record, and stops when asked to,
 * after the papers in hand.
 */
export function runInBackground<T>(input: {
  runId: string;
  studyId: string;
  kind: RunKind;
  papers: T[];
  idOf: (paper: T) => string;
  concurrency: number;
  handle: (paper: T) => Promise<{ outcome: RunOutcome; usage: unknown }>;
}): Promise<void> {
  const { runId, papers } = input;
  // Entered before the first await, so that nobody can start the same work twice
  startScreeningRun(input.studyId, papers.map(input.idOf), Date.now(), runId, input.kind);
  const queue = [...papers];
  let usage: ModelUsage[] = [];
  let handled = 0;

  const work = async () => {
    while (queue.length > 0 && !isStopping(runId)) {
      const paper = queue.shift()!;
      let outcome: RunOutcome = "failed";
      try {
        const result = await input.handle(paper);
        outcome = result.outcome;
        usage = addUsage(usage, result.usage);
      } catch (error) {
        console.error(`[${input.kind}] paper failed`, { sourceId: input.idOf(paper), error });
      }
      handled++;
      recordScreeningEvent(runId, true);
      await countRunOutcome(runId, outcome, usage).catch((error) =>
        console.error(`[${input.kind}] could not count an outcome`, error),
      );
    }
  };

  return (async () => {
    try {
      await Promise.all(Array.from({ length: Math.max(1, input.concurrency) }, work));
    } finally {
      endScreeningRun(runId);
      await finishRunRecord(runId, handled, papers.length).catch((error) =>
        console.error(`[${input.kind}] could not close the run record`, error),
      );
    }
  })();
}
