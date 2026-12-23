/**
 * The set-up a study has fixed for its screening, and what a run does otherwise.
 *
 * A screening that was measured against people (a calibration) says something about later
 * runs only as far as they screen the same way: the same models with the same settings, the
 * same prompts, the same criteria, decided by the same rule. A study fixes the set-up of the
 * run that was measured; from then on every run is compared with it, before it starts and
 * on record. What a provider answers with can change under the same model name, so the
 * model versions that answered are compared as well, once a run has them.
 *
 * Not compared: the code of the tool apart from its prompts. It may change between runs
 * (the commits are on record with each run).
 */
import { criterionName } from "@/lib/plain-verdict";

export interface SetupModel {
  provider: string;
  model: string;
  temperature?: number | null;
  reasoning_effort?: string | null;
  thinking_level?: string | null;
  thinking_budget?: number | null;
}

/** The set-up as a run records it (see runConfig). */
export interface SetupConfig {
  mode?: string | null;
  voting?: boolean | null;
  promptFingerprint?: string | null;
  testMode?: boolean | null;
  models?: SetupModel[] | null;
}

export interface SetupCriteria {
  researchQuestions?: string[] | null;
  inclusionCriteria?: string[] | null;
  exclusionCriteria?: string[] | null;
}

export interface Setup {
  config: SetupConfig | null;
  criteria: SetupCriteria | null;
}

/** One thing a run does otherwise than the fixed set-up. */
export interface SetupDifference {
  /** What differs, e.g. "Model of OpenAI" or "Criterion I2" */
  what: string;
  fixed: string;
  here: string;
}

/** The versions that answered, by "provider:model". */
export type ServedVersions = Record<string, string[]>;

const PROVIDER_NAME: Record<string, string> = {
  openai: "OpenAI",
  claude: "Anthropic",
  gemini: "Google",
  fake: "the made-up provider",
};
const providerName = (provider: string) => PROVIDER_NAME[provider] ?? provider;

const SETTINGS: { key: keyof SetupModel; name: string }[] = [
  { key: "temperature", name: "Temperature" },
  { key: "reasoning_effort", name: "Reasoning effort" },
  { key: "thinking_level", name: "Thinking level" },
  { key: "thinking_budget", name: "Thinking budget" },
];

const setting = (value: unknown) =>
  value === null || value === undefined || value === "" ? "the model's default" : String(value);

/** A model with what it was set to, for where several of a provider are compared at once. */
const described = (m: SetupModel) => {
  const set = SETTINGS.flatMap(({ key, name }) =>
    m[key] === null || m[key] === undefined ? [] : [`${name.toLowerCase()} ${m[key]}`],
  );
  return set.length > 0 ? `${m.model} (${set.join(", ")})` : m.model;
};

function modelDifferences(fixed: SetupModel[], here: SetupModel[]): SetupDifference[] {
  const differences: SetupDifference[] = [];
  const providers = [...new Set([...fixed, ...here].map((m) => m.provider))];
  for (const provider of providers) {
    const was = fixed.filter((m) => m.provider === provider);
    const now = here.filter((m) => m.provider === provider);
    const name = providerName(provider);
    if (was.length === 1 && now.length === 1) {
      if (was[0].model !== now[0].model) {
        differences.push({ what: `Model of ${name}`, fixed: was[0].model, here: now[0].model });
        continue;
      }
      for (const { key, name: settingName } of SETTINGS) {
        if (setting(was[0][key]) !== setting(now[0][key])) {
          differences.push({
            what: `${settingName} of ${now[0].model}`,
            fixed: setting(was[0][key]),
            here: setting(now[0][key]),
          });
        }
      }
      continue;
    }
    const list = (models: SetupModel[]) => models.map(described).sort().join(", ");
    if (list(was) !== list(now)) {
      differences.push({
        what: `${was.length <= 1 && now.length <= 1 ? "Model" : "Models"} of ${name}`,
        fixed: list(was) || "none: it does not answer",
        here: list(now) || "none: it does not answer",
      });
    }
  }
  return differences;
}

const short = (text: string, most = 200) =>
  text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text;
/** A wording as it is shown: in quotes, so that it is clear where it begins and ends. */
const wording = (text: string | undefined) =>
  text === undefined ? "not there" : `\u201c${short(text)}\u201d`;

function textDifferences(
  fixed: string[],
  here: string[],
  kind: { one: (index: number, text: string) => string; all: string },
): SetupDifference[] {
  const differences: SetupDifference[] = [];
  if (fixed.length !== here.length) {
    differences.push({ what: kind.all, fixed: String(fixed.length), here: String(here.length) });
  }
  for (let i = 0; i < Math.max(fixed.length, here.length); i++) {
    if (fixed[i] === here[i]) continue;
    differences.push({
      what: kind.one(i, here[i] ?? fixed[i]),
      fixed: wording(fixed[i]),
      here: wording(here[i]),
    });
  }
  return differences;
}

const MODE_WORDS: Record<string, string> = {
  per_criterion: "one call per criterion",
  all_criteria: "all criteria in one call",
};

/**
 * What a run with the set-up `here` does otherwise than the fixed one; empty when it
 * screens the same way. A set-up that is not known cannot be compared, and says so.
 */
export function setupDifferences(fixed: Setup, here: Setup): SetupDifference[] {
  if (!here.config) {
    return [
      {
        what: "Set-up",
        fixed: "on record",
        here: "not known: the python service did not answer",
      },
    ];
  }
  const was = fixed.config ?? {};
  const now = here.config;
  const differences: SetupDifference[] = [];

  if (Boolean(was.testMode) !== Boolean(now.testMode)) {
    const words = (test: unknown) => (test ? "made up (test mode)" : "real");
    differences.push({ what: "Models", fixed: words(was.testMode), here: words(now.testMode) });
  }
  differences.push(...modelDifferences(was.models ?? [], now.models ?? []));
  if (Boolean(was.voting) !== Boolean(now.voting)) {
    const words = (voting: unknown) => (voting ? "the majority of the models" : "one model alone");
    differences.push({ what: "Decision", fixed: words(was.voting), here: words(now.voting) });
  }
  if ((was.mode ?? "") !== (now.mode ?? "")) {
    const words = (mode: unknown) => MODE_WORDS[String(mode)] ?? String(mode ?? "unknown");
    differences.push({ what: "Calls", fixed: words(was.mode), here: words(now.mode) });
  }
  if ((was.promptFingerprint ?? "") !== (now.promptFingerprint ?? "")) {
    differences.push({
      what: "Prompts of the tool",
      fixed: `wording ${was.promptFingerprint ?? "unknown"}`,
      here: `wording ${now.promptFingerprint ?? "unknown"}`,
    });
  }

  const criteria = (c: SetupCriteria | null) => ({
    questions: c?.researchQuestions ?? [],
    inclusion: c?.inclusionCriteria ?? [],
    exclusion: c?.exclusionCriteria ?? [],
  });
  const before = criteria(fixed.criteria);
  const after = criteria(here.criteria);
  differences.push(
    ...textDifferences(before.questions, after.questions, {
      one: (i) => `Research question ${i + 1}`,
      all: "Research questions",
    }),
    ...textDifferences(before.inclusion, after.inclusion, {
      one: (i, text) => `Criterion ${criterionName(text, "I", i).label}`,
      all: "Inclusion criteria",
    }),
    ...textDifferences(before.exclusion, after.exclusion, {
      one: (i, text) => `Criterion ${criterionName(text, "E", i).label}`,
      all: "Exclusion criteria",
    }),
  );
  return differences;
}

/** The versions the providers named in their answers, from a run's usage. */
export function servedVersions(usage: unknown): ServedVersions {
  const versions: ServedVersions = {};
  for (const entry of Array.isArray(usage) ? usage : []) {
    const { provider, model, served } = (entry ?? {}) as Record<string, unknown>;
    if (typeof provider !== "string" || typeof model !== "string" || !Array.isArray(served)) {
      continue;
    }
    const named = served.filter((v): v is string => typeof v === "string" && v !== "");
    if (named.length > 0) versions[`${provider}:${model}`] = [...new Set(named)].sort();
  }
  return versions;
}

/**
 * Models that answered with a version the fixed run never had: the provider has changed
 * what the name stands for. A model whose version the fixed run does not know (the provider
 * named none) cannot be compared and is left out.
 */
export function versionDifferences(
  fixed: ServedVersions | null | undefined,
  here: ServedVersions,
): SetupDifference[] {
  return Object.entries(here).flatMap(([key, versions]) => {
    const known = fixed?.[key];
    if (!known || known.length === 0) return [];
    const others = versions.filter((v) => !known.includes(v));
    if (others.length === 0) return [];
    return [
      {
        what: `Version of ${key.slice(key.indexOf(":") + 1)} that answered`,
        fixed: known.join(", "),
        here: versions.join(", "),
      },
    ];
  });
}

/** A difference in one line: "Model of OpenAI: gpt-6-luna (fixed: gpt-6.1-terra)". */
export const differenceInWords = (d: SetupDifference) => `${d.what}: ${d.here} (fixed: ${d.fixed})`;

export interface SetupFix {
  id: string;
  runId: string | null;
  config: unknown;
  criteria: unknown;
  served: unknown;
  createdAt: Date | string;
  liftedAt: Date | string | null;
}

const time = (at: Date | string) => new Date(at).getTime();

/**
 * The fix a run is to be compared with: the one in force when it started, and for a run
 * from before any was in force, the next one that was made (the run led up to it). None
 * when the study never fixed a set-up after the run and none was in force.
 */
export function fixFor<T extends SetupFix>(
  fixes: T[],
  run: { id: string; startedAt: Date | string },
): T | null {
  const own = fixes
    .filter((f) => f.runId === run.id)
    .sort((a, b) => time(b.createdAt) - time(a.createdAt));
  if (own[0]) return own[0];
  const started = time(run.startedAt);
  const inForce = fixes
    .filter(
      (f) => time(f.createdAt) <= started && (f.liftedAt === null || time(f.liftedAt) > started),
    )
    .sort((a, b) => time(b.createdAt) - time(a.createdAt));
  if (inForce[0]) return inForce[0];
  const later = fixes
    .filter((f) => time(f.createdAt) > started)
    .sort((a, b) => time(a.createdAt) - time(b.createdAt));
  return later[0] ?? null;
}

/** The fix that counts now, if any. */
export function fixInForce<T extends SetupFix>(fixes: T[]): T | null {
  return (
    fixes
      .filter((f) => f.liftedAt === null)
      .sort((a, b) => time(b.createdAt) - time(a.createdAt))[0] ?? null
  );
}

/** How a run stands to the fixed set-up, as the pages and the records say it. */
export interface RunSetup {
  /** The fix it is compared with */
  fixId: string;
  fixedAt: string;
  /** fixed: its own set-up was fixed; same; differs */
  state: "fixed" | "same" | "differs";
  differences: SetupDifference[];
  /** Model versions that answered and that the fixed run never had */
  versions: SetupDifference[];
}

export function runSetup<T extends SetupFix>(
  fixes: T[],
  run: {
    id: string;
    startedAt: Date | string;
    config: unknown;
    criteria: unknown;
    usage?: unknown;
  },
): RunSetup | null {
  const fix = fixFor(fixes, run);
  if (!fix) return null;
  const own = fix.runId === run.id;
  const differences = own
    ? []
    : setupDifferences(
        {
          config: fix.config as SetupConfig | null,
          criteria: fix.criteria as SetupCriteria | null,
        },
        {
          config: run.config as SetupConfig | null,
          criteria: run.criteria as SetupCriteria | null,
        },
      );
  const versions = own
    ? []
    : versionDifferences(fix.served as ServedVersions | null, servedVersions(run.usage));
  return {
    fixId: fix.id,
    fixedAt: new Date(fix.createdAt).toISOString(),
    state: own ? "fixed" : differences.length > 0 ? "differs" : "same",
    differences,
    versions,
  };
}
