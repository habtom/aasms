import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { appliedMigrations } from "@/lib/db-migrations";
import { deleteFile, downloadFile, uploadFile } from "@/lib/file-store";
import { frontendVersion, serviceVersion, versionWarnings } from "@/lib/app-version";
import { currentUser } from "@/lib/current-user";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";

/**
 * The setup check: whether every part of the installation works and is set up as a
 * study needs it, with what to do where it is not. Calls no model; the model test is
 * separate (POST /api/setup-check/models), because it costs a little.
 */

/** note: optional, and nothing the screening depends on */
export type CheckStatus = "ok" | "note" | "warn" | "error";

export interface Check {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  /** What to do about it */
  fix?: string;
}

interface LimitInfo {
  per_minute: number;
  source: "setting" | "account" | "default";
  /** The tokens are those the model writes, not those of the whole call */
  written?: boolean;
}

export interface ServiceModel {
  provider: string;
  model: string;
  temperature: number | null;
  reasoning_effort?: string;
  thinking_level?: string;
  thinking_budget?: number;
  price?: { input: number; output: number } | null;
  limits: { requests: LimitInfo; tokens: LimitInfo } | null;
  preview: boolean;
  /** Whether the provider offers the model to this account; null when it cannot be told */
  offered?: boolean | null;
  /** The setting in .env that names it */
  setting?: string | null;
}

/** What the python service reports at GET /api/setup-check. */
export interface ServiceReport {
  version: { commit?: string | null; committed_at?: string | null; local_changes?: boolean | null };
  mode: "per_criterion" | "all_criteria";
  voting: boolean;
  prompt_fingerprint: string;
  test_mode: boolean;
  models: ServiceModel[];
  /** The larger ones, which classify and help with the coding */
  classification_models?: Pick<ServiceModel, "provider" | "model" | "offered" | "setting">[];
  keys: { anthropic: boolean; openai: boolean; google: boolean };
  providers: string[];
  concurrency: number;
  rate_limits_auto: boolean;
  prices_as_of: string;
  pdf_retrieval: {
    contact_email: boolean;
    openalex: boolean;
    semantic_scholar: boolean;
    elsevier: boolean;
    ieee: boolean;
    acm: boolean;
  };
}

export async function checkDatabase(): Promise<Check> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const migrations = await appliedMigrations();
    return {
      id: "database",
      title: "Database",
      status: migrations ? "ok" : "warn",
      detail: migrations
        ? `Connected; ${migrations.length} migrations applied, the last ${migrations.at(-1)}.`
        : "Connected, but its migration history cannot be read.",
      fix: migrations
        ? undefined
        : "Apply the migrations: ./scripts/up.sh does it, or npm run db:deploy in frontend.",
    };
  } catch (error) {
    return {
      id: "database",
      title: "Database",
      status: "error",
      detail: `Not reachable: ${error instanceof Error ? error.message.split("\n")[0] : error}`,
      fix: "Start it (docker compose up -d, or ./scripts/up.sh) and check DATABASE_URL.",
    };
  }
}

/** Writes, reads and deletes a small file in the file store. */
export async function checkFileStore(): Promise<Check> {
  const where =
    process.env.FILE_STORE === "s3"
      ? "an S3 store (FILE_STORE=s3)"
      : `the folder ${process.env.FILE_STORE_DIR || "./data/files"}`;
  const path = `setup-check/probe-${randomUUID()}.txt`;
  try {
    await uploadFile(path, Buffer.from("setup check"), { "Content-Type": "text/plain" });
    const back = (await downloadFile(path)).toString();
    await deleteFile(path);
    if (back !== "setup check") throw new Error("the file came back changed");
    return { id: "files", title: "File store", status: "ok", detail: `PDFs are kept in ${where}.` };
  } catch (error) {
    return {
      id: "files",
      title: "File store",
      status: "error",
      detail: `Cannot write to ${where}: ${error instanceof Error ? error.message : error}`,
      fix: "Check FILE_STORE_DIR (and its permissions) or the S3 settings.",
    };
  }
}

const PROVIDER_NAME: Record<string, string> = {
  openai: "OpenAI",
  claude: "Anthropic",
  gemini: "Google",
};

const SOURCE_TEXT: Record<LimitInfo["source"], string> = {
  setting: "set in .env",
  account: "90% of the account's limit",
  default: "default",
};

/** The limits a model is paced to, in words. */
export function limitsText(limits: ServiceModel["limits"]): string {
  if (!limits) return "no limit";
  const n = (value: number) => value.toLocaleString("en-US");
  return (
    `${n(limits.requests.per_minute)} calls (${SOURCE_TEXT[limits.requests.source]}) and ` +
    `${n(limits.tokens.per_minute)} tokens${limits.tokens.written ? " written" : ""} ` +
    `(${SOURCE_TEXT[limits.tokens.source]}) a minute`
  );
}

/** A key without billing passes every test here and then stops a screening after some papers. */
const GOOGLE_NEEDS_BILLING =
  "Google does not say what a key may use. One without billing answers only a few calls a day, " +
  "so link a billing account to its project before the first screening.";

type NamedModel = Pick<ServiceModel, "provider" | "model" | "offered" | "setting">;

/** What to do about models that their providers have switched off; undefined when all are there. */
function replaceThem(models: NamedModel[]): string | undefined {
  const gone = models.filter((m) => m.offered === false);
  return gone.length === 0
    ? undefined
    : `Name another model as ${gone.map((m) => m.setting ?? m.model).join(" and ")} in ` +
        "python-service/.env, then start the app again.";
}

/** The checks that come from the python service's report. */
export function serviceChecks(report: ServiceReport | null): Check[] {
  if (!report) {
    return [
      {
        id: "service",
        title: "Python service",
        status: "error",
        detail: "Did not answer, so nothing can be screened.",
        fix: "Start it (./scripts/up.sh, or uv run uvicorn in python-service) and check PYTHON_SERVICE_URL.",
      },
    ];
  }

  const checks: Check[] = [];
  const keys = Object.entries(report.keys).filter(([, set]) => set).length;
  if (report.test_mode) {
    checks.push({
      id: "keys",
      title: "Models",
      status: "warn",
      detail:
        "Test mode: every model is a fake one that answers yes. Screening results mean nothing.",
      fix: "Remove E2E_TEST_MODE from the python service's settings.",
    });
  } else if (keys === 0) {
    checks.push({
      id: "keys",
      title: "API keys",
      status: "error",
      detail: "No API key is set, so no model can screen.",
      fix: "Put ANTHROPIC_API_KEY, OPENAI_API_KEY and GOOGLE_API_KEY in python-service/.env.",
    });
  } else {
    const named = (["anthropic", "openai", "google"] as const)
      .filter((k) => report.keys[k])
      .map((k) => ({ anthropic: "Anthropic", openai: "OpenAI", google: "Google" })[k]);
    checks.push({
      id: "keys",
      title: "API keys",
      status: keys >= 2 ? "ok" : "warn",
      detail:
        `Keys for ${named.join(", ")}. ` +
        (report.voting
          ? "Every model votes and the majority decides."
          : "One model decides alone: there is no vote."),
      fix: keys >= 2 ? undefined : "With two or more keys, the models vote on every criterion.",
    });
  }

  for (const model of report.test_mode ? [] : report.models) {
    if (model.offered === false) {
      const provider = PROVIDER_NAME[model.provider] ?? model.provider;
      checks.push({
        id: `model-${model.provider}`,
        title: `${provider}: ${model.model}`,
        status: "error",
        detail: `${provider} does not offer this model to your account, or no longer. Every vote of it would fail, so no screening starts.`,
        fix: replaceThem([model]),
      });
      continue;
    }
    const problems: string[] = [];
    const fixes: string[] = [];
    if (model.preview) {
      problems.push("a preview model, which its provider can change or retire without notice");
      fixes.push("Choose a stable model for a study.");
    }
    if (!model.price) {
      problems.push("no price known, so costs leave it out");
      fixes.push("Add its price to MODEL_PRICES in python-service/.env.");
    }
    const settingsText = [
      model.temperature !== null ? `temperature ${model.temperature}` : "no temperature",
      model.reasoning_effort && `reasoning effort ${model.reasoning_effort}`,
      model.thinking_level && `thinking level ${model.thinking_level}`,
      model.thinking_budget && `thinking budget ${model.thinking_budget}`,
      model.price && `$${model.price.input} and $${model.price.output} per million tokens`,
    ]
      .filter(Boolean)
      .join(", ");
    checks.push({
      id: `model-${model.provider}`,
      title: `${PROVIDER_NAME[model.provider] ?? model.provider}: ${model.model}`,
      status: problems.length ? "warn" : "ok",
      detail:
        `${settingsText}. Paced to ${limitsText(model.limits)}.` +
        (model.provider === "gemini" ? ` ${GOOGLE_NEEDS_BILLING}` : "") +
        (problems.length ? ` Note: ${problems.join("; ")}.` : ""),
      fix: fixes.join(" ") || undefined,
    });
  }

  const larger = report.test_mode ? [] : (report.classification_models ?? []);
  if (larger.length > 0) {
    const fix = replaceThem(larger);
    const names = larger.filter((m) => !fix || m.offered === false).map((m) => m.model);
    checks.push({
      id: "classification-models",
      title: "Models of the classification",
      status: fix ? "error" : "ok",
      detail: `${fix ? "Not offered to your account, or no longer: " : ""}${names.join(", ")}.`,
      fix,
    });
  }

  checks.push({
    id: "mode",
    title: "Screening",
    status: "ok",
    detail:
      (report.mode === "per_criterion"
        ? "One call per criterion and model"
        : "All criteria in one call per model") +
      `, ${report.concurrency} papers at a time; prompts ${report.prompt_fingerprint}.`,
  });

  checks.push({
    id: "pdf",
    title: "Open-access PDFs",
    status: report.pdf_retrieval.contact_email ? "ok" : "note",
    detail: report.pdf_retrieval.contact_email
      ? "Contact email set for Unpaywall."
      : "No contact email, so Unpaywall cannot be asked for open-access PDFs. Optional: the " +
        "title and abstract screening does not need it.",
    fix: report.pdf_retrieval.contact_email
      ? undefined
      : "To fetch PDFs later, set OA_CONTACT_EMAIL in python-service/.env.",
  });
  const { openalex, semantic_scholar } = report.pdf_retrieval;
  checks.push({
    id: "citations",
    title: "References and citations",
    status: openalex ? "ok" : "note",
    detail:
      (openalex
        ? "OpenAlex key set."
        : "No OpenAlex key. Without one, OpenAlex answers only a few calls a day, which is " +
          "not enough for snowballing. Nothing else needs it.") +
      (semantic_scholar
        ? " Semantic Scholar key set."
        : " Semantic Scholar works without a key, but is often busy then, and slower."),
    fix: openalex
      ? undefined
      : "For snowballing, get a free key at openalex.org/settings/api and set " +
        "OPENALEX_API_KEY in python-service/.env.",
  });
  return checks;
}

/** Every check, the reports behind them, and who is signed in. */
export async function runSetupCheck(headers: Headers) {
  const [database, files, report] = await Promise.all([
    checkDatabase(),
    checkFileStore(),
    fetch(`${PYTHON_SERVICE_URL}/api/setup-check`, { signal: AbortSignal.timeout(5000) })
      .then((res) => (res.ok ? (res.json() as Promise<ServiceReport>) : null))
      .catch(() => null),
  ]);
  const frontend = frontendVersion();
  const service = report ? serviceVersion(report.version ?? {}) : null;
  const warnings = versionWarnings(frontend, service);
  const user = currentUser(headers);
  const gate = process.env.TRUST_GATE_USER === "true";

  const checks: Check[] = [
    database,
    files,
    ...serviceChecks(report),
    {
      id: "version",
      title: "Code version",
      status: warnings.length ? "warn" : "ok",
      detail:
        `Frontend ${frontend.commit ?? "unknown"}, python service ${service?.commit ?? "unknown"}.` +
        (warnings.length ? ` ${warnings.join(" ")}` : ""),
    },
    {
      id: "gate",
      title: "Sign-in",
      status: "ok",
      detail: gate
        ? `Behind the ORCID sign-in gate${user ? `; signed in as ${user.name}` : ""}.`
        : "No sign-in gate: for an installation on this computer only.",
    },
  ];
  return { checks, report, frontend, user };
}
