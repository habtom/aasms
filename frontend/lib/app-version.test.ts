import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const execFileSync = vi.hoisted(() => vi.fn());
vi.mock("child_process", () => ({ execFileSync, default: { execFileSync } }));

import {
  fetchScreeningConfig,
  frontendVersion,
  resetFrontendVersion,
  versionWarnings,
} from "./app-version";

describe("frontendVersion", () => {
  beforeEach(() => {
    resetFrontendVersion();
    execFileSync.mockReset();
    vi.unstubAllEnvs();
  });

  it("takes the commit from APP_COMMIT, as set in images", () => {
    vi.stubEnv("APP_COMMIT", "abc1234");
    vi.stubEnv("APP_COMMIT_DATE", "2026-12-21T10:00:00+01:00");

    expect(frontendVersion()).toEqual({
      commit: "abc1234",
      committedAt: "2026-12-21T10:00:00+01:00",
      localChanges: null,
    });
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it("takes local changes from APP_LOCAL_CHANGES in images", () => {
    vi.stubEnv("APP_COMMIT", "abc1234");
    vi.stubEnv("APP_LOCAL_CHANGES", "true");
    expect(frontendVersion().localChanges).toBe(true);

    resetFrontendVersion();
    vi.stubEnv("APP_LOCAL_CHANGES", "false");
    expect(frontendVersion().localChanges).toBe(false);
  });

  it("asks git otherwise, and notices local changes to the code", () => {
    vi.stubEnv("APP_COMMIT", "");
    execFileSync.mockImplementation((_cmd: string, args: string[]) => {
      if (args[0] === "rev-parse") return "def5678\n";
      if (args[0] === "log") return "2026-12-20T23:00:00+01:00\n";
      if (args[0] === "status") return " M lib/screening-outcome.ts\n";
      throw new Error("unexpected");
    });

    expect(frontendVersion()).toEqual({
      commit: "def5678",
      committedAt: "2026-12-20T23:00:00+01:00",
      localChanges: true,
    });
    const statusArgs = execFileSync.mock.calls.find((c) => c[1][0] === "status")?.[1];
    expect(statusArgs).toContain("lib");
    expect(statusArgs).toContain("--untracked-files=no");
  });

  it("reports an unknown version without git", () => {
    vi.stubEnv("APP_COMMIT", "");
    execFileSync.mockImplementation(() => {
      throw new Error("git: not found");
    });

    expect(frontendVersion()).toEqual({ commit: null, committedAt: null, localChanges: null });
  });
});

describe("versionWarnings", () => {
  const v = (commit: string | null, localChanges: boolean | null = false) => ({
    commit,
    committedAt: null,
    localChanges,
  });

  it("is quiet when both services run the same clean commit", () => {
    expect(versionWarnings(v("abc1234"), v("abc1234"))).toEqual([]);
  });

  it("warns about different versions, local changes and a silent service", () => {
    expect(versionWarnings(v("abc1234"), v("def5678"))[0]).toMatch(/different versions/);
    expect(versionWarnings(v("abc1234"), v("abc1234", true))[0]).toMatch(/local changes/);
    expect(versionWarnings(v("abc1234"), null)[0]).toMatch(/did not answer/);
  });
});

describe("fetchScreeningConfig", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns the service's answer into the app's names", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            version: { commit: "abc1234", committed_at: "2026-12-21", local_changes: false },
            mode: "per_criterion",
            voting: true,
            models: [{ provider: "claude", model: "claude-haiku-4-5", temperature: 0.1 }],
            prompt_fingerprint: "0123456789ab",
            test_mode: false,
          }),
        ),
      ),
    );

    const config = await fetchScreeningConfig();

    expect(config?.version).toEqual({
      commit: "abc1234",
      committedAt: "2026-12-21",
      localChanges: false,
    });
    expect(config?.models[0].model).toBe("claude-haiku-4-5");
  });

  it("gives null when the service is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    expect(await fetchScreeningConfig()).toBeNull();
  });
});
