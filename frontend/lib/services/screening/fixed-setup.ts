import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fetchScreeningConfig, type ScreeningConfig } from "@/lib/app-version";
import { personLabel } from "@/lib/current-user";
import {
  fixInForce,
  servedVersions,
  setupDifferences,
  type SetupConfig,
  type SetupCriteria,
  type SetupDifference,
} from "@/lib/fixed-setup";
import { ScreeningError, type StudyCriteria } from "./criteria";
import { runConfig } from "./run-record";

/**
 * The set-up a study has fixed for the screening of titles and abstracts (see
 * lib/fixed-setup.ts): storing it, lifting it, and what a run started now would do otherwise.
 */

const STAGE = "SCREENING" as const;

/** Every fix of the study, oldest first; the newest that is not lifted counts. */
export function fixesOf(studyId: string) {
  return prisma.fixedSetup.findMany({
    where: { studyId, stage: STAGE },
    orderBy: { createdAt: "asc" },
  });
}

/** A fix as the pages show it. */
export interface FixedSetupView {
  id: string;
  runId: string | null;
  /** When the run whose set-up it is started; null when that run is not of this study */
  runStartedAt: string | null;
  /** The study it was fixed in, when it was taken over from another one */
  takenFrom: string | null;
  fixedAt: string;
  fixedByName: string | null;
  note: string | null;
  liftedAt: string | null;
  config: SetupConfig;
  criteria: SetupCriteria;
}

/** What a screening started now would do otherwise than the fixed set-up. */
export interface SetupCheck {
  fixId: string;
  fixedAt: string;
  /** Empty: it would screen the same way */
  differences: SetupDifference[];
}

type Fix = Awaited<ReturnType<typeof fixesOf>>[number];

async function view(fix: Fix): Promise<FixedSetupView> {
  const run = fix.runId
    ? await prisma.screeningRun.findUnique({
        where: { id: fix.runId },
        select: { startedAt: true },
      })
    : null;
  return {
    id: fix.id,
    runId: fix.runId,
    runStartedAt: run?.startedAt.toISOString() ?? null,
    takenFrom: fix.takenFrom,
    fixedAt: fix.createdAt.toISOString(),
    fixedByName: personLabel(fix.fixedBy),
    note: fix.note,
    liftedAt: fix.liftedAt?.toISOString() ?? null,
    config: fix.config as SetupConfig,
    criteria: fix.criteria as SetupCriteria,
  };
}

/** The set-up the python service and the study's criteria would give a run now. */
function setupNow(config: ScreeningConfig | null, criteria: StudyCriteria) {
  return {
    config: config ? (runConfig(config) as SetupConfig) : null,
    criteria,
  };
}

/**
 * Compares a screening that would start now with the fixed set-up; null when the study
 * has fixed none. Pass the python service's set-up when it is at hand, or it is asked.
 */
export async function setupCheckNow(
  studyId: string,
  criteria: StudyCriteria,
  config?: ScreeningConfig | null,
): Promise<SetupCheck | null> {
  const fix = fixInForce(await fixesOf(studyId));
  if (!fix) return null;
  const now = setupNow(config === undefined ? await fetchScreeningConfig() : config, criteria);
  return {
    fixId: fix.id,
    fixedAt: fix.createdAt.toISOString(),
    differences: setupDifferences(
      { config: fix.config as SetupConfig, criteria: fix.criteria as SetupCriteria },
      now,
    ),
  };
}

/** The fix in force, the earlier ones, and what a run started now would do otherwise. */
export async function fixedSetupOverview(studyId: string) {
  const study = await prisma.study.findUnique({
    where: { id: studyId },
    select: {
      researchQuestions: { orderBy: { order: "asc" }, select: { question: true } },
      parameters: {
        select: {
          inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
          exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
        },
      },
    },
  });
  if (!study) throw new ScreeningError("Study not found", 404);
  const fixes = await fixesOf(studyId);
  const inForce = fixInForce(fixes);
  const criteria: StudyCriteria = {
    researchQuestions: study.researchQuestions.map((rq) => rq.question),
    inclusionCriteria: study.parameters?.inclusionCriteria.map((c) => c.criterion) ?? [],
    exclusionCriteria: study.parameters?.exclusionCriteria.map((c) => c.criterion) ?? [],
  };
  return {
    fixed: inForce ? await view(inForce) : null,
    earlier: await Promise.all(fixes.filter((f) => f.id !== inForce?.id).map(view)),
    now: inForce ? await setupCheckNow(studyId, criteria) : null,
    // What this study could take over, while it has nothing fixed itself
    elsewhere: inForce ? [] : await fixedElsewhere(studyId),
  };
}

/** A set-up that another study of this installation has fixed. */
export interface FixedElsewhere {
  fixId: string;
  study: string;
  fixedAt: string;
  models: string[];
  promptFingerprint: string | null;
}

/**
 * The set-ups in force in the other studies, the newest first. A set-up that several
 * studies have (one fixed it, the others took it over) is offered once, under the name of
 * the study it was fixed in.
 */
export async function fixedElsewhere(studyId: string): Promise<FixedElsewhere[]> {
  const fixes = await prisma.fixedSetup.findMany({
    where: { stage: STAGE, liftedAt: null, studyId: { not: studyId } },
    orderBy: { createdAt: "desc" },
    include: { study: { select: { title: true } } },
  });
  const offered = new Map<string, (typeof fixes)[number]>();
  for (const fix of fixes) {
    const key = JSON.stringify([fix.config, fix.criteria]);
    const known = offered.get(key);
    // The one of the study that fixed it itself stands for the others
    if (!known || (known.takenFrom !== null && fix.takenFrom === null)) offered.set(key, fix);
  }
  return [...offered.values()].map((fix) => {
    const config = fix.config as SetupConfig;
    return {
      fixId: fix.id,
      study: fix.takenFrom ?? fix.study.title,
      fixedAt: fix.createdAt.toISOString(),
      models: (config.models ?? []).map((m) => m.model),
      promptFingerprint: config.promptFingerprint ?? null,
    };
  });
}

/**
 * Takes over the set-up that another study has fixed: for a study whose papers are to be
 * screened with a set-up that was measured elsewhere (the calibration ran in a study of
 * its own). The criteria of that set-up come along, so this study's own criteria are
 * compared with them word for word.
 */
export async function takeSetup(
  studyId: string,
  fixId: string,
  by: string | null,
): Promise<FixedSetupView> {
  const [study, source] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { id: true } }),
    prisma.fixedSetup.findFirst({
      where: { id: fixId, stage: STAGE, liftedAt: null, studyId: { not: studyId } },
      include: { study: { select: { title: true } } },
    }),
  ]);
  if (!study) throw new ScreeningError("Study not found", 404);
  if (!source) {
    throw new ScreeningError("This set-up is not fixed in another study any more.", 404);
  }
  const now = new Date();
  const [, fix] = await prisma.$transaction([
    prisma.fixedSetup.updateMany({
      where: { studyId, stage: STAGE, liftedAt: null },
      data: { liftedAt: now, liftedBy: by },
    }),
    prisma.fixedSetup.create({
      data: {
        studyId,
        stage: STAGE,
        takenFrom: source.takenFrom ?? source.study.title,
        config: source.config as Prisma.InputJsonValue,
        criteria: source.criteria as Prisma.InputJsonValue,
        ...(source.served ? { served: source.served as Prisma.InputJsonValue } : {}),
        note: source.note,
        fixedBy: by,
        createdAt: now,
      },
    }),
  ]);
  return view(fix);
}

/**
 * Fixes the set-up of a run of the study: from now on every screening of titles and
 * abstracts is compared with it. A fix that was in force stays on record as lifted.
 */
export async function fixSetup(
  studyId: string,
  runId: string,
  by: string | null,
  note: string | null = null,
): Promise<FixedSetupView> {
  const run = await prisma.screeningRun.findFirst({ where: { id: runId, studyId } });
  if (!run) throw new ScreeningError("This run is not a run of the study.", 404);
  if (run.stage !== STAGE) {
    throw new ScreeningError(
      "Only the set-up of a screening of titles and abstracts can be fixed.",
      409,
    );
  }
  if (!run.config) {
    throw new ScreeningError(
      "The set-up of this run is not on record (the python service did not answer when it started), so it cannot be fixed.",
      409,
    );
  }
  const now = new Date();
  const served = servedVersions(run.usage);
  const [, fix] = await prisma.$transaction([
    prisma.fixedSetup.updateMany({
      where: { studyId, stage: STAGE, liftedAt: null },
      data: { liftedAt: now, liftedBy: by },
    }),
    prisma.fixedSetup.create({
      data: {
        studyId,
        stage: STAGE,
        runId: run.id,
        config: run.config as Prisma.InputJsonValue,
        criteria: run.criteria as Prisma.InputJsonValue,
        ...(Object.keys(served).length > 0 ? { served } : {}),
        note: note?.trim() ? note.trim().slice(0, 500) : null,
        fixedBy: by,
        createdAt: now,
      },
    }),
  ]);
  return view(fix);
}

/** Lifts the fix in force: runs are no longer compared with it, and it stays on record. */
export async function liftSetup(studyId: string, by: string | null): Promise<void> {
  const lifted = await prisma.fixedSetup.updateMany({
    where: { studyId, stage: STAGE, liftedAt: null },
    data: { liftedAt: new Date(), liftedBy: by },
  });
  if (lifted.count === 0) throw new ScreeningError("No set-up is fixed for this study.", 409);
}
