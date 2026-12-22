import { execFileSync } from "child_process";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";

/** The commit a service runs, as both services report it. */
export interface CodeVersion {
  commit: string | null;
  committedAt: string | null;
  /** True when tracked code differs from the commit; null when it cannot be told. */
  localChanges: boolean | null;
}

/** The models and settings the python service would screen with right now. */
export interface ScreeningConfig {
  version: CodeVersion;
  mode: "per_criterion" | "all_criteria";
  voting: boolean;
  models: {
    provider: string;
    model: string;
    temperature: number | null;
    reasoning_effort?: string;
    /** USD per million input and output tokens; null when the price is not known */
    price?: { input: number; output: number } | null;
  }[];
  prompt_fingerprint: string;
  test_mode: boolean;
  /** The date of the list prices */
  prices_as_of?: string;
  /** Whether several models could vote on a classification */
  voting_available?: boolean;
  /** How many papers a classification works on at the same time */
  concurrency?: number;
  /** The same for the full-text screening */
  full_text_concurrency?: number;
}

// Files whose local edits change what the frontend does
const CODE_PATHS = [
  "app",
  "lib",
  "components",
  "hooks",
  "context",
  "prisma",
  "types",
  "package.json",
  "package-lock.json",
];

function git(args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
  } catch {
    return null;
  }
}

let cached: CodeVersion | null = null;

/** true or false from an environment variable such as APP_LOCAL_CHANGES; null if unset. */
function envFlag(name: string): boolean | null {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === "true" || value === "1" || value === "yes") return true;
  if (value === "false" || value === "0" || value === "no") return false;
  return null;
}

/** The commit the frontend runs, from APP_COMMIT (set in images) or from git. */
export function frontendVersion(): CodeVersion {
  if (cached) return cached;
  const fromEnv = process.env.APP_COMMIT?.trim();
  if (fromEnv) {
    cached = {
      commit: fromEnv,
      committedAt: process.env.APP_COMMIT_DATE?.trim() || null,
      // Set by scripts/up.sh from git when it builds the images
      localChanges: envFlag("APP_LOCAL_CHANGES"),
    };
    return cached;
  }
  const commit = git(["rev-parse", "--short=7", "HEAD"]);
  if (!commit) {
    cached = { commit: null, committedAt: null, localChanges: null };
    return cached;
  }
  const status = git(["status", "--porcelain", "--untracked-files=no", "--", ...CODE_PATHS]);
  cached = {
    commit,
    committedAt: git(["log", "-1", "--format=%cI"]),
    localChanges: status === null ? null : status.length > 0,
  };
  return cached;
}

/** Only for tests. */
export function resetFrontendVersion(): void {
  cached = null;
}

/** The python service reports snake_case; the app uses camelCase. */
export function serviceVersion(raw: {
  commit?: string | null;
  committed_at?: string | null;
  local_changes?: boolean | null;
}): CodeVersion {
  return {
    commit: raw.commit ?? null,
    committedAt: raw.committed_at ?? null,
    localChanges: raw.local_changes ?? null,
  };
}

/** What a reader of the run record should be warned about, in words. */
export function versionWarnings(frontend: CodeVersion, service: CodeVersion | null): string[] {
  const warnings: string[] = [];
  if (!service) {
    warnings.push("The python service did not answer, so its version is unknown.");
  } else if (frontend.commit && service.commit && frontend.commit !== service.commit) {
    warnings.push(
      `The two services run different versions (frontend ${frontend.commit}, python service ${service.commit}). Restart both after an update.`,
    );
  }
  if (frontend.localChanges || service?.localChanges) {
    warnings.push(
      "The code has local changes that are not in a commit, so the commit does not describe it exactly.",
    );
  }
  if (!frontend.commit) {
    warnings.push("The frontend's version is unknown (no git and no APP_COMMIT).");
  }
  return warnings;
}

/** What the python service would screen with now; null when it does not answer. */
export const fetchScreeningConfig = () => fetchConfig("screening-config");

/** What the python service would classify with now; null when it does not answer. */
export const fetchClassificationConfig = (voting: boolean) =>
  fetchConfig(`classification-config?voting=${voting}`);

async function fetchConfig(endpoint: string): Promise<ScreeningConfig | null> {
  try {
    const res = await fetch(`${PYTHON_SERVICE_URL}/api/${endpoint}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = await res.json();
    return { ...body, version: serviceVersion(body.version ?? {}) };
  } catch {
    return null;
  }
}
