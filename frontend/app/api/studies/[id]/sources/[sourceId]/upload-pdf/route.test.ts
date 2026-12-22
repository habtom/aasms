// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findFirst: vi.fn(), update: vi.fn() },
  sourceAnalysis: { findUnique: vi.fn(), upsert: vi.fn() },
  analysisVote: { updateMany: vi.fn(), createMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/file-store", () => ({
  uploadFile: vi.fn(),
  initializeBucket: vi.fn(),
  generateStoragePath: () => "studies/st1/s1.pdf",
}));
const runs = vi.hoisted(() => ({
  startRunRecord: vi.fn(),
  countRunOutcome: vi.fn(),
  finishRunRecord: vi.fn(),
  currentSetup: vi.fn(),
}));
vi.mock("@/lib/services/screening/run-record", () => runs);

import { POST } from "./route";

const source = {
  id: "s1",
  studyId: "st1",
  title: "A paper",
  authors: "A. Author",
  abstract: "Text",
  venue: null,
  doi: null,
  publicationDate: null,
  importBatchId: "batch-1",
  study: {
    facets: [],
    researchQuestions: [{ question: "RQ1" }],
    parameters: { inclusionCriteria: [{ criterion: "IC1" }], exclusionCriteria: [] },
  },
};

const tiedVotes = {
  votes: [
    { provider: "claude", model: "m1", decision: true, confidence: 0.8 },
    { provider: "openai", model: "m2", decision: false, confidence: 0.7 },
  ],
  agreementRatio: 0.5,
  voteCount: 1,
  totalVoters: 2,
};

function upload() {
  const form = new FormData();
  form.append("file", new File([new Uint8Array([37, 80, 68, 70])], "paper.pdf"));
  return POST(
    new NextRequest("http://localhost/api/studies/st1/sources/s1/upload-pdf", {
      method: "POST",
      body: form,
    }),
    { params: Promise.resolve({ id: "st1", sourceId: "s1" }) },
  );
}

function pythonReplies(body: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body))));
}

describe("POST upload-pdf: the full-text inclusion analysis", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.source.findFirst.mockResolvedValue(source);
    mockPrisma.sourceAnalysis.findUnique.mockResolvedValue({ inclusionRecommendation: false });
    mockPrisma.sourceAnalysis.upsert.mockResolvedValue({ id: "analysis-1" });
    runs.startRunRecord.mockResolvedValue({ id: "run-1" });
    runs.currentSetup.mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends a paper whose votes tied to Needs review, never out", async () => {
    pythonReplies({
      recommendation: "exclude",
      needsReview: true,
      inclusionReasoning: "",
      exclusionReasoning: "The valid votes are tied.",
      confidence: 0,
      inclusionCriteria: [
        { criterion: "IC1", decision: false, undecided: true, votingDetails: tiedVotes },
      ],
      exclusionCriteria: [],
      votingEnabled: true,
      votingSummary: { undecidedCriteria: 1 },
      usage: [{ provider: "claude", model: "m1", calls: 1, input_tokens: 100, output_tokens: 10 }],
    });

    const response = await upload();

    expect(response.status).toBe(200);
    const status = mockPrisma.source.update.mock.calls.at(-1)![0].data;
    expect(status).toMatchObject({ status: "NEEDS_REVIEW", finalDecision: null });
    expect(status.decisionRationale).toMatch(/^Needs review/);
    // The votes are kept, with the run that cast them
    expect(mockPrisma.sourceAnalysis.upsert.mock.calls[0][0].update).toMatchObject({
      inclusionRecommendation: false,
      votingEnabled: true,
    });
    expect(mockPrisma.analysisVote.createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(mockPrisma.analysisVote.createMany.mock.calls[0][0].data[0]).toMatchObject({
      stage: "FULL_TEXT",
      runId: "run-1",
    });
    expect(runs.countRunOutcome).toHaveBeenCalledWith("run-1", "review", [
      expect.objectContaining({ provider: "claude", calls: 1 }),
    ]);
    expect(runs.finishRunRecord).toHaveBeenCalledWith("run-1", 1, 1);
  });

  it("excludes a paper that a decided criterion rules out", async () => {
    pythonReplies({
      recommendation: "exclude",
      needsReview: false,
      inclusionReasoning: "",
      exclusionReasoning: "Not about planning.",
      confidence: 0.9,
      inclusionCriteria: [{ criterion: "IC1", decision: false }],
      exclusionCriteria: [],
    });

    await upload();

    expect(mockPrisma.source.update.mock.calls.at(-1)![0].data).toMatchObject({
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
      decisionRationale: "Not about planning.",
    });
    expect(runs.countRunOutcome).toHaveBeenCalledWith("run-1", "exclude", []);
  });

  it("does not record a run when the paper was already included", async () => {
    mockPrisma.sourceAnalysis.findUnique.mockResolvedValue({ inclusionRecommendation: true });
    pythonReplies({
      recommendation: "include",
      inclusionReasoning: "Skipped (Already included)",
      exclusionReasoning: "",
      confidence: 1,
      inclusionCriteria: [],
      exclusionCriteria: [],
      classifications: [],
    });

    await upload();

    expect(mockPrisma.source.update.mock.calls.at(-1)![0].data).toMatchObject({
      status: "CLASSIFIED",
      finalDecision: "INCLUDE",
    });
    expect(runs.startRunRecord).not.toHaveBeenCalled();
    expect(mockPrisma.sourceAnalysis.upsert.mock.calls[0][0].update).not.toHaveProperty(
      "votingEnabled",
    );
  });
});
