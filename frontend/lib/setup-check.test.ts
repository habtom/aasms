// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";

const mockPrisma = vi.hoisted(() => ({ $queryRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import {
  checkDatabase,
  checkFileStore,
  limitsText,
  runSetupCheck,
  serviceChecks,
  type ServiceReport,
} from "./setup-check";

function report(overrides: Partial<ServiceReport> = {}): ServiceReport {
  return {
    version: { commit: "abc1234", committed_at: null, local_changes: false },
    mode: "per_criterion",
    voting: true,
    prompt_fingerprint: "0123456789ab",
    test_mode: false,
    models: [
      {
        provider: "openai",
        model: "gpt-6.1-terra",
        temperature: null,
        price: { input: 1, output: 5 },
        limits: {
          requests: { per_minute: 500, source: "default" },
          tokens: { per_minute: 1_800_000, source: "account" },
        },
        preview: false,
      },
    ],
    keys: { anthropic: true, openai: true, google: true },
    providers: ["claude", "openai", "gemini"],
    concurrency: 5,
    rate_limits_auto: true,
    prices_as_of: "2026-12-21",
    pdf_retrieval: {
      contact_email: true,
      openalex: true,
      semantic_scholar: false,
      elsevier: false,
    },
    ...overrides,
  };
}

const byId = <T extends { id: string }>(checks: T[], id: string) =>
  checks.find((c) => c.id === id)!;

describe("checks from the python service", () => {
  it("passes a complete set-up, with each model's settings and pacing", () => {
    const checks = serviceChecks(report());
    expect(checks.every((c) => c.status === "ok")).toBe(true);
    const model = byId(checks, "model-openai");
    expect(model.title).toBe("OpenAI: gpt-6.1-terra");
    expect(model.detail).toContain(
      "500 calls (default) and 1,800,000 tokens (90% of the account's limit) a minute",
    );
    expect(byId(checks, "keys").detail).toMatch(/majority decides/);
  });

  it("fails when a provider has switched a model off, and says what to do", () => {
    const advice = "Delete the line OPENAI_SMALL_MODEL in python-service/.env.";
    const gone = { ...report().models[0], offered: false, advice };
    const larger = [
      { provider: "claude", model: "claude-large", offered: true, advice: null },
      { provider: "openai", model: "gpt-large", offered: false, advice: "Delete OPENAI_MODEL." },
    ];
    const checks = serviceChecks(report({ models: [gone], classification_models: larger }));
    expect(byId(checks, "model-openai")).toMatchObject({
      status: "error",
      detail: expect.stringContaining("does not offer this model to your account"),
      fix: advice,
    });
    expect(byId(checks, "classification-models")).toMatchObject({
      status: "error",
      detail: "Not offered to your account, or no longer: gpt-large.",
      fix: "Delete OPENAI_MODEL.",
    });
    // All there, or not to be told: nothing to do
    const there = larger.map((m) => ({ ...m, offered: m.offered || null, advice: null }));
    const fine = serviceChecks(report({ classification_models: there }));
    expect(byId(fine, "classification-models")).toMatchObject({
      status: "ok",
      detail: "claude-large, gpt-large.",
      fix: undefined,
    });
  });

  it("warns about preview models, unknown prices, one key and no contact email", () => {
    const checks = serviceChecks(
      report({
        models: [
          {
            ...report().models[0],
            model: "gemini-3-flash-preview",
            provider: "gemini",
            preview: true,
            price: null,
          },
        ],
        keys: { anthropic: false, openai: true, google: false },
        voting: false,
        pdf_retrieval: { ...report().pdf_retrieval, contact_email: false },
      }),
    );
    const model = byId(checks, "model-gemini");
    expect(model.status).toBe("warn");
    expect(model.detail).toMatch(/preview model/);
    expect(model.fix).toMatch(/MODEL_PRICES/);
    expect(model.detail).toMatch(/link a billing account/);
    expect(byId(checks, "keys").status).toBe("warn");
    expect(byId(checks, "pdf").fix).toMatch(/OA_CONTACT_EMAIL/);
    // Optional, so it does not count as something to look at
    expect(byId(checks, "pdf").status).toBe("note");
  });

  it("says what snowballing and the search for PDFs need, without a warning", () => {
    const { pdf_retrieval } = report();
    const checks = serviceChecks(report({ pdf_retrieval: { ...pdf_retrieval, openalex: false } }));
    expect(byId(checks, "citations").status).toBe("note");
    expect(byId(checks, "citations").fix).toMatch(/OPENALEX_API_KEY/);
    // Both need the key, so neither says that it is the only one
    expect(byId(checks, "citations").detail).not.toMatch(/nothing else/i);
    // Only what is missing is asked for
    expect(byId(checks, "pdf").status).toBe("note");
    expect(byId(checks, "pdf").fix).toMatch(/OPENALEX_API_KEY/);
    expect(byId(checks, "pdf").fix).not.toMatch(/OA_CONTACT_EMAIL/);
    expect(byId(serviceChecks(report()), "pdf").status).toBe("ok");
  });

  it("fails without keys or without the service, and flags test mode", () => {
    expect(
      byId(
        serviceChecks(report({ keys: { anthropic: false, openai: false, google: false } })),
        "keys",
      ).status,
    ).toBe("error");
    expect(serviceChecks(null)).toEqual([
      expect.objectContaining({ id: "service", status: "error" }),
    ]);
    expect(byId(serviceChecks(report({ test_mode: true })), "keys").detail).toMatch(/Test mode/);
  });

  it("says where each limit comes from", () => {
    expect(limitsText(null)).toBe("no limit");
    const { limits } = report().models[0];
    expect(limitsText(limits)).toBe(
      "500 calls (default) and 1,800,000 tokens (90% of the account's limit) a minute",
    );
    expect(limitsText({ ...limits!, tokens: { ...limits!.tokens, written: true } })).toMatch(
      /1,800,000 tokens written/,
    );
  });
});

describe("database and file store", () => {
  let dir: string;
  beforeEach(async () => {
    vi.clearAllMocks();
    dir = await mkdtemp(path.join(tmpdir(), "aasms-setup-"));
    vi.stubEnv("FILE_STORE", "");
    vi.stubEnv("FILE_STORE_DIR", dir);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });

  it("reports the database and its last migration", async () => {
    mockPrisma.$queryRaw
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ migration_name: "a_init" }, { migration_name: "b_next" }]);
    const check = await checkDatabase();
    expect(check.status).toBe("ok");
    expect(check.detail).toContain("2 migrations applied, the last b_next");

    mockPrisma.$queryRaw.mockRejectedValueOnce(new Error("connect ECONNREFUSED\nmore"));
    const down = await checkDatabase();
    expect(down.status).toBe("error");
    expect(down.detail).toBe("Not reachable: connect ECONNREFUSED");
  });

  it("writes, reads and removes a file in the folder", async () => {
    const check = await checkFileStore();
    expect(check.status).toBe("ok");
    expect(check.detail).toContain(dir);
  });

  it("puts the checks together, with the service's", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(report()))));
    const result = await runSetupCheck(new Headers());
    expect(result.checks.map((c) => c.id)).toEqual([
      "database",
      "files",
      "keys",
      "model-openai",
      "mode",
      "pdf",
      "citations",
      "version",
      "gate",
    ]);
  });
});
