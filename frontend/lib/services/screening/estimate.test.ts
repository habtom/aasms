// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScreeningConfig } from "@/lib/app-version";

const mockPrisma = vi.hoisted(() => ({
  study: { findUnique: vi.fn() },
  source: { findMany: vi.fn() },
  screeningRun: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

const mockVersion = vi.hoisted(() => ({ fetchScreeningConfig: vi.fn() }));
vi.mock("@/lib/app-version", () => mockVersion);

import { estimateScreening, historyFromRuns, papersForEstimate } from "./estimate";

const config: ScreeningConfig = {
  version: { commit: "abc1234", committedAt: null, localChanges: false },
  mode: "per_criterion",
  voting: true,
  models: [
    { provider: "openai", model: "gpt-5-mini", temperature: null },
    { provider: "claude", model: "claude-haiku-4-5", temperature: 0.1 },
  ],
  prompt_fingerprint: "0123456789ab",
  test_mode: false,
};

function usage(model: string, calls: number, output: number) {
  return { provider: "x", model, calls, input_tokens: calls * 500, output_tokens: output };
}

function run(overrides: Record<string, unknown> = {}) {
  return {
    usage: [usage("gpt-5-mini", 100, 90_000), usage("claude-haiku-4-5", 100, 20_000)],
    config: {
      mode: "per_criterion",
      testMode: false,
      models: [{ model: "gpt-5-mini" }, { model: "claude-haiku-4-5" }],
    },
    trigger: "import",
    startedAt: new Date("2026-12-21T10:00:00Z"),
    finishedAt: new Date("2026-12-21T10:10:00Z"),
    included: 20,
    excluded: 30,
    needsReview: 0,
    failed: 0,
    ...overrides,
  };
}

describe("history of earlier runs", () => {
  it("adds up tokens per model and seconds per paper of runs with the same set-up", () => {
    const history = historyFromRuns([run(), run({ included: 10, excluded: 0 })], config);

    expect(history.measured).toEqual([
      { model: "gpt-5-mini", calls: 200, input_tokens: 100_000, output_tokens: 180_000 },
      { model: "claude-haiku-4-5", calls: 200, input_tokens: 100_000, output_tokens: 40_000 },
    ]);
    // 20 minutes for 60 papers
    expect(history.secondsPerPaper).toBeCloseTo(1200 / 60);
  });

  it("leaves out other modes, test runs and models no longer used", () => {
    const history = historyFromRuns(
      [
        run({ config: { mode: "all_criteria", models: [] } }),
        run({ config: { mode: "per_criterion", testMode: true, models: [] } }),
        run({ usage: [usage("gemini-x", 10, 5_000)] }),
      ],
      config,
    );
    expect(history.measured).toEqual([]);
  });

  it("takes the time only from batches with exactly the same models", () => {
    const history = historyFromRuns(
      [
        run({ trigger: "single", included: 1, excluded: 0 }),
        run({ included: 3, excluded: 2 }),
        run({ config: { mode: "per_criterion", models: [{ model: "gpt-5-mini" }] } }),
        run({ finishedAt: null }),
      ],
      config,
    );
    expect(history.secondsPerPaper).toBeNull();
    // Their tokens still count
    expect(history.measured[0].calls).toBe(400);
  });
});

describe("papers for the estimate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the title and abstract fields of the import screening", async () => {
    mockPrisma.source.findMany.mockResolvedValue([
      {
        title: "T",
        abstract: "A",
        venue: "V",
        publicationDate: new Date("2024-05-01T00:00:00Z"),
      },
    ]);

    const papers = await papersForEstimate("study-1", "SCREENING", ["s1"]);

    expect(mockPrisma.source.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { studyId: "study-1", id: { in: ["s1"] } } }),
    );
    expect(papers).toEqual([{ title: "T", abstract: "A", venue: "V", publication_date: "2024" }]);
  });

  it("takes the papers whose text is there for the full text, with the PDF still unread", async () => {
    const paper = {
      authors: [],
      abstract: "A",
      venue: null,
      doi: null,
      publicationDate: null,
      status: "PENDING",
      finalDecision: null,
      needsPdf: false,
      hasPdf: false,
      storagePath: null,
      metadataChosen: null,
      metadataParsed: null,
      metadataExtension: null,
    };
    mockPrisma.source.findMany.mockResolvedValue([
      { ...paper, title: "With PDF", hasPdf: true, storagePath: "study-1/s1.pdf" },
      { ...paper, title: "Web page", storagePath: "study-1/s2.html" },
      { ...paper, title: "Abstract only" },
      { ...paper, title: "Needs its PDF", needsPdf: true },
    ]);

    const papers = await papersForEstimate("study-1", "FULL_TEXT");

    expect(mockPrisma.source.findMany.mock.calls[0][0].where).toEqual({
      studyId: "study-1",
      status: "PENDING",
    });
    expect(papers).toHaveLength(2);
    expect(papers[0]).toMatchObject({ title: "With PDF", has_pdf: true, text_chars: null });
    // Neither is read yet: both count as the longest text
    expect(papers[1]).toMatchObject({ title: "Web page", has_pdf: true, text_chars: null });
  });
});

describe("estimateScreening", () => {
  const criteria = (...inclusion: string[]) => ({
    researchQuestions: [{ question: "Which agents plan?" }],
    parameters: {
      inclusionCriteria: inclusion.map((criterion) => ({ criterion })),
      exclusionCriteria: [],
    },
  });
  const service = vi.fn(async (..._args: [string, RequestInit]) => Response.json({ papers: 1 }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", service);
    mockVersion.fetchScreeningConfig.mockResolvedValue(config);
    mockPrisma.source.findMany.mockResolvedValue([]);
    mockPrisma.screeningRun.findMany.mockResolvedValue([]);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("counts the prompts with the study's own criteria", async () => {
    mockPrisma.study.findUnique.mockResolvedValue(criteria("It plans"));
    expect(await estimateScreening("study-1", "SCREENING", ["s1"])).toEqual({ papers: 1 });
    expect(JSON.parse(service.mock.calls[0][1].body as string)).toMatchObject({
      research_questions: ["Which agents plan?"],
      inclusion_criteria: ["It plans"],
      exclusion_criteria: [],
    });
  });

  it("has nothing to estimate without criteria, or without the python service", async () => {
    mockPrisma.study.findUnique.mockResolvedValue(criteria());
    await expect(estimateScreening("study-1", "SCREENING", ["s1"])).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("no inclusion or exclusion criteria yet"),
    });
    mockPrisma.study.findUnique.mockResolvedValue(criteria("It plans"));
    mockVersion.fetchScreeningConfig.mockResolvedValue(null);
    await expect(estimateScreening("study-1", "SCREENING", ["s1"])).rejects.toMatchObject({
      status: 502,
    });
    expect(service).not.toHaveBeenCalled();
  });

  it("passes on that a provider has switched a model off, so that no run starts", async () => {
    mockPrisma.study.findUnique.mockResolvedValue(criteria("It plans"));
    const detail = "OpenAI does not offer gpt-5-mini to your account, or no longer.";
    service.mockResolvedValueOnce(Response.json({ detail }, { status: 409 }));
    await expect(estimateScreening("study-1", "SCREENING", ["s1"])).rejects.toMatchObject({
      status: 409,
      message: detail,
    });
    // Anything else is no reason not to start
    service.mockResolvedValueOnce(Response.json({ detail: "x" }, { status: 500 }));
    await expect(estimateScreening("study-1", "SCREENING", ["s1"])).rejects.toMatchObject({
      status: 502,
    });
  });
});
