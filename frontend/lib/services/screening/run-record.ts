import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fetchScreeningConfig, frontendVersion, type ScreeningConfig } from "@/lib/app-version";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";
import type { ModelUsage } from "@/lib/services/screening/usage";

/**
 * The record of a screening run: which papers, with which code, models, prompt wording
 * and criteria, and what came out. It is written when the screening starts, so a run
 * that never ends is still on record, and every vote it casts points to it.
 */

export type RunTrigger =
  | "import"
  | "resume"
  | "again"
  | "single"
  | "full_text"
  | "stability"
  | "classification";
export type RunOutcome = "include" | "exclude" | "review" | "failed";

export interface RunCriteria {
  researchQuestions: string[];
  inclusionCriteria: string[];
  exclusionCriteria: string[];
}

const OUTCOME_FIELD = {
  include: "included",
  exclude: "excluded",
  review: "needsReview",
  failed: "failed",
} as const;

/** True when either service ran code that differs from its commit; null when unknown. */
export function anyLocalChanges(
  frontend: boolean | null,
  service: boolean | null | undefined,
): boolean | null {
  if (frontend === true || service === true) return true;
  if (frontend === false && service === false) return false;
  return null;
}

/** The set-up as stored with the run, in the app's names. */
export function runConfig(config: ScreeningConfig | null) {
  if (!config) return Prisma.DbNull;
  return {
    mode: config.mode,
    voting: config.voting,
    models: config.models,
    promptFingerprint: config.prompt_fingerprint,
    testMode: config.test_mode,
    pricesAsOf: config.prices_as_of ?? null,
  };
}

/** The import the papers came from, when they all came from the same one. */
export function commonImportBatch(sources: { importBatchId: string | null }[]): string | null {
  const ids = new Set(sources.map((s) => s.importBatchId));
  return ids.size === 1 ? [...ids][0] : null;
}

/** Asks the python service for its set-up; call it just before the screening starts. */
export async function currentSetup() {
  return { frontend: frontendVersion(), config: await fetchScreeningConfig() };
}

export async function startRunRecord(input: {
  studyId: string;
  stage: "SCREENING" | "FULL_TEXT";
  trigger: RunTrigger;
  paperCount: number;
  importBatchId: string | null;
  criteria: RunCriteria;
  setup: Awaited<ReturnType<typeof currentSetup>>;
  /** ORCID iD of who started it, on a server with sign-in */
  startedBy?: string | null;
  /** The expected cost and time, worked out just before the start */
  estimate?: ScreeningEstimate | null;
}) {
  const { frontend, config } = input.setup;
  return prisma.screeningRun.create({
    data: {
      studyId: input.studyId,
      stage: input.stage,
      trigger: input.trigger,
      startedBy: input.startedBy ?? null,
      paperCount: input.paperCount,
      importBatchId: input.importBatchId,
      frontendCommit: frontend.commit,
      serviceCommit: config?.version.commit ?? null,
      localChanges: anyLocalChanges(frontend.localChanges, config?.version.localChanges),
      config: runConfig(config),
      criteria: { ...input.criteria },
      estimate: input.estimate
        ? (JSON.parse(JSON.stringify(input.estimate)) as Prisma.InputJsonObject)
        : Prisma.DbNull,
    },
    select: { id: true },
  });
}

/**
 * Counts one paper's outcome in its run. `usage` is the run's usage so far, which
 * the caller adds up from each paper's result (one caller per run, paper by paper).
 */
export async function countRunOutcome(runId: string, outcome: RunOutcome, usage?: ModelUsage[]) {
  await prisma.screeningRun.update({
    where: { id: runId },
    data: {
      [OUTCOME_FIELD[outcome]]: { increment: 1 },
      ...(usage ? { usage: usage.map((entry) => ({ ...entry })) } : {}),
    },
  });
}

/**
 * Closes the record. A run that handled fewer papers than it was given counts as
 * stopped, even when its stream ended without an error. `problem` is what stopped it, or
 * why papers were not judged, in words for the person.
 */
export async function finishRunRecord(
  runId: string,
  handled: number,
  paperCount: number,
  problem: string | null = null,
) {
  await prisma.screeningRun.update({
    where: { id: runId },
    data: {
      status: handled >= paperCount ? "FINISHED" : "STOPPED",
      finishedAt: new Date(),
      problem: problem?.slice(0, 1000) ?? null,
    },
  });
}

/** A run that a problem ended early, as the pages say it. */
export interface StoppedRun {
  id: string;
  kind: "screening" | "full_text" | "classification" | "pdfs" | "texts";
  problem: string;
  /** Papers judged, of those it was given */
  judged: number;
  total: number;
}

const KIND_OF_STAGE = {
  SCREENING: "screening",
  FULL_TEXT: "full_text",
  CLASSIFICATION: "classification",
} as const;

/**
 * The newest run of each kind, where a problem ended it early. Once another run of the
 * kind has started, the problem is out of date.
 */
export async function stoppedRuns(studyId: string): Promise<StoppedRun[]> {
  const newest = await prisma.screeningRun.findMany({
    where: { studyId, trigger: { not: "stability" } },
    orderBy: { startedAt: "desc" },
    distinct: ["stage"],
  });
  return newest.flatMap((run) =>
    run.status === "STOPPED" && run.problem
      ? [
          {
            id: run.id,
            kind: KIND_OF_STAGE[run.stage],
            problem: run.problem,
            judged: run.included + run.excluded + run.needsReview,
            total: run.paperCount,
          },
        ]
      : [],
  );
}
