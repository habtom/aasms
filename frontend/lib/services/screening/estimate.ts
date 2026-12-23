import { prisma } from "@/lib/db";
import { fetchScreeningConfig, type ScreeningConfig } from "@/lib/app-version";
import { buildSourceContent, getChosenMetadata } from "@/lib/api-utils/source-preparation";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { parseUsage, type ModelPrice } from "@/lib/services/screening/usage";
import { publicationYear } from "@/lib/publication-year";
import { hasText } from "@/lib/source-groups";
import { criteriaOf, ScreeningError, type StudyCriteria } from "./criteria";
import type { SetupCheck } from "./fixed-setup";
import { fullTextCandidates } from "./full-text-papers";

/**
 * What a screening should cost and how long it should take, worked out before it
 * runs: the python service renders the prompts the papers would get and counts them,
 * with the tokens and time measured in earlier runs of this installation.
 */

export type EstimateStage = "SCREENING" | "FULL_TEXT";

export interface EstimateRange {
  low: number;
  mid: number;
  high: number;
}

export interface ModelEstimate {
  provider: string;
  model: string;
  calls: number;
  input_tokens: EstimateRange;
  output_tokens: EstimateRange;
  /** "measured": from earlier runs; "default": rough figures per provider */
  output_basis: "measured" | "default";
  price: ModelPrice | null;
  cost_usd: EstimateRange | null;
  minutes_at_rate_limit: number | null;
}

export interface ScreeningEstimate {
  stage: "screening" | "full_text" | "classification";
  papers: number;
  mode: "per_criterion" | "all_criteria" | "all_facets";
  voting: boolean;
  criteria: number;
  calls_per_paper: number;
  calls: number;
  models: ModelEstimate[];
  cost_usd: EstimateRange | null;
  unpriced_models: string[];
  minutes: EstimateRange;
  /** "measured": earlier runs; "typical": typical call times; "rate_limit": the limits */
  time_basis: "measured" | "typical" | "rate_limit";
  bottleneck: {
    provider: string;
    model: string;
    limit: "tokens" | "requests";
    per_minute: number;
    /** "setting": .env; "account": reported by the provider; "default": rate_limiter.py */
    source?: "setting" | "account" | "default";
    /** What each call counts for its answer; null where only what is written counts */
    reply_cap_counted: number | null;
  } | null;
  concurrency: number;
  /** Full text: some PDFs are not read yet, so the longest text was assumed */
  text_upper_bound: boolean;
  prices_as_of: string;
  test_mode: boolean;
  reasoning_effort: string | null;
  /** What the models are asked about every paper; not kept with the run, which has it anyway */
  asks?: StudyCriteria;
  /** Where the study has fixed a set-up: what this screening would do otherwise */
  setup?: SetupCheck | null;
}

export interface EstimatePaper {
  title: string;
  abstract: string | null;
  venue: string | null;
  publication_date: string | null;
  text_chars?: number | null;
  has_pdf?: boolean;
}

interface RunForHistory {
  usage: unknown;
  config: unknown;
  trigger: string;
  startedAt: Date;
  finishedAt: Date | null;
  included: number;
  excluded: number;
  needsReview: number;
  failed: number;
}

// Single-paper runs say little about the time a batch takes
const MIN_PAPERS_FOR_TIME = 10;

/**
 * Tokens per model and seconds per paper of earlier finished runs with the same
 * stage and mode, in test mode only from test runs and otherwise only from real ones.
 * The time comes only from runs with exactly the same models.
 */
export function historyFromRuns(runs: RunForHistory[], config: ScreeningConfig) {
  const models = new Set(config.models.map((m) => m.model));
  const sameSetUp = (run: RunForHistory) => {
    const c = run.config as { mode?: string; testMode?: boolean } | null;
    return c?.mode === config.mode && Boolean(c?.testMode) === Boolean(config.test_mode);
  };

  const measured = new Map<
    string,
    { model: string; calls: number; input_tokens: number; output_tokens: number }
  >();
  let seconds = 0;
  let papers = 0;
  for (const run of runs.filter(sameSetUp)) {
    for (const entry of parseUsage(run.usage)) {
      if (!models.has(entry.model)) continue;
      const sum = measured.get(entry.model) ?? {
        model: entry.model,
        calls: 0,
        input_tokens: 0,
        output_tokens: 0,
      };
      sum.calls += entry.calls;
      sum.input_tokens += entry.input_tokens;
      sum.output_tokens += entry.output_tokens;
      measured.set(entry.model, sum);
    }

    const runModels = ((run.config as { models?: { model: string }[] } | null)?.models ?? []).map(
      (m) => m.model,
    );
    const handled = run.included + run.excluded + run.needsReview + run.failed;
    const sameModels =
      runModels.length === models.size && runModels.every((model) => models.has(model));
    if (
      sameModels &&
      run.trigger !== "single" &&
      run.finishedAt &&
      handled >= MIN_PAPERS_FOR_TIME
    ) {
      seconds += (run.finishedAt.getTime() - run.startedAt.getTime()) / 1000;
      papers += handled;
    }
  }

  return {
    measured: [...measured.values()],
    secondsPerPaper: papers > 0 ? seconds / papers : null,
  };
}

/** The papers as the screening would send them. */
export async function papersForEstimate(
  studyId: string,
  stage: EstimateStage,
  sourceIds?: string[],
): Promise<EstimatePaper[]> {
  if (stage === "SCREENING") {
    const sources = await prisma.source.findMany({
      where: { studyId, id: { in: sourceIds ?? [] } },
      select: { title: true, abstract: true, venue: true, publicationDate: true },
    });
    // The fields of the import screening (import/stream)
    return sources.map((s) => ({
      title: s.title,
      abstract: s.abstract,
      venue: s.venue,
      publication_date: publicationYear(s.publicationDate)?.toString() ?? null,
    }));
  }

  const sources = await fullTextCandidates(studyId, sourceIds);
  return sources.map((s) => {
    const content = buildSourceContent(s, getChosenMetadata(s), { includePublicationDate: true });
    // The analysis reads a stored text, whose length is not known yet
    const hasPdf = hasText(s);
    return {
      title: content.title,
      abstract: content.abstract,
      venue: content.venue,
      publication_date: content.publication_date || null,
      has_pdf: hasPdf,
      text_chars: hasPdf ? null : String(content.content_excerpt || "").length,
    };
  });
}

/**
 * The estimate for screening these papers of a study now. Without source ids, the
 * full-text stage takes every paper that waits for it and whose text is there.
 */
export async function estimateScreening(
  studyId: string,
  stage: EstimateStage,
  sourceIds?: string[],
): Promise<ScreeningEstimate> {
  const criteria = await criteriaOf(studyId);
  const [papers, config] = await Promise.all([
    papersForEstimate(studyId, stage, sourceIds),
    fetchScreeningConfig(),
  ]);
  if (!config) throw new ScreeningError("The python service did not answer", 502);

  const runs = await prisma.screeningRun.findMany({
    where: { stage, status: "FINISHED" },
    orderBy: { startedAt: "desc" },
    take: 50,
    select: {
      usage: true,
      config: true,
      trigger: true,
      startedAt: true,
      finishedAt: true,
      included: true,
      excluded: true,
      needsReview: true,
      failed: true,
    },
  });
  const history = historyFromRuns(runs, config);

  const response = await fetch(`${PYTHON_SERVICE_URL}/api/screening-estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      stage: stage === "FULL_TEXT" ? "full_text" : "screening",
      papers,
      research_questions: criteria.researchQuestions,
      inclusion_criteria: criteria.inclusionCriteria,
      exclusion_criteria: criteria.exclusionCriteria,
      measured: history.measured,
      measured_seconds_per_paper: history.secondsPerPaper,
    }),
  });
  if (!response.ok) {
    throw new ScreeningError(...(await refusal(response)));
  }
  return (await response.json()) as ScreeningEstimate;
}

/**
 * Why the python service gave no estimate, and the status to pass on. A 409 is meant for
 * the person: a provider has switched off a model, and no run may start with it.
 */
export async function refusal(response: Response): Promise<[message: string, status: number]> {
  const said = response.status === 409 && (await response.json().catch(() => null))?.detail;
  return typeof said === "string"
    ? [said, 409]
    : [`The python service could not estimate (${response.status})`, 502];
}

/** The estimate for a run's record, or null when it cannot be worked out. */
export async function estimateForRecord(
  studyId: string,
  stage: EstimateStage,
  sourceIds?: string[],
): Promise<ScreeningEstimate | null> {
  try {
    return await estimateScreening(studyId, stage, sourceIds);
  } catch (error) {
    console.error("[screening-estimate] no estimate for the run record", error);
    return null;
  }
}
