/**
 * A screening that stopped early and was taken up again is on record as several runs.
 * Where a screening is measured and reported, they are the parts of one.
 */

/** What of a run says whether it takes up another one. */
export interface RunPart {
  trigger: string;
  paperCount: number;
  included: number;
  excluded: number;
  needsReview: number;
  config: unknown;
  criteria: unknown;
}

type Counts = Pick<RunPart, "paperCount" | "included" | "excluded" | "needsReview">;

/** The papers a run came to a result on. */
export const judgedBy = (run: Counts) => run.included + run.excluded + run.needsReview;

/** The papers a run was given and has no result on. */
export const leftBy = (run: Counts) => run.paperCount - judgedBy(run);

/** What has to be the same for two runs to be one screening: models, prompts and criteria. */
function setUpOf(run: RunPart): string {
  const config = (run.config ?? {}) as Record<string, unknown>;
  const criteria = (run.criteria ?? {}) as Record<string, unknown>;
  const models = ((config.models ?? []) as Record<string, unknown>[]).map((m) => [
    m.provider,
    m.model,
    m.temperature,
    m.reasoning_effort,
    m.thinking_level,
    m.thinking_budget,
  ]);
  return JSON.stringify([
    config.mode,
    config.voting,
    config.promptFingerprint,
    models,
    criteria.researchQuestions,
    criteria.inclusionCriteria,
    criteria.exclusionCriteria,
  ]);
}

/**
 * The title and abstract screenings behind these runs, oldest first, each with its parts:
 * a run, and those that took up the papers it had left, with the same set-up. Screening
 * a single paper, or a sample for the stability check, in between changes nothing.
 */
export function screeningsOf<T extends RunPart>(runs: T[]): T[][] {
  const screenings: T[][] = [];
  let last: T[] | null = null;
  for (const run of runs) {
    const before = last?.at(-1);
    const takesUp =
      before && run.trigger === "resume" && leftBy(before) > 0 && setUpOf(run) === setUpOf(before);
    if (takesUp) {
      last!.push(run);
      continue;
    }
    screenings.push([run]);
    if (run.trigger !== "single" && run.trigger !== "stability") last = screenings.at(-1)!;
  }
  return screenings;
}
