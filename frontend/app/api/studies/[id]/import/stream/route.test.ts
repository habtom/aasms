import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { endScreeningRun, liveScreeningRuns, startScreeningRun } from "@/lib/screening-runs";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: {
    findMany: vi.fn(),
  },
}));

const mockPersistence = vi.hoisted(() => ({
  saveScreeningResult: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/api-utils/screening-persistence", () => mockPersistence);
const mockRunRecord = vi.hoisted(() => ({
  currentSetup: vi.fn(async () => ({
    frontend: { commit: "abc1234", committedAt: null, localChanges: false },
    config: { mode: "per_criterion" } as object | null,
  })),
  startRunRecord: vi.fn(async () => ({ id: "run-1" })),
  countRunOutcome: vi.fn(async () => {}),
  finishRunRecord: vi.fn(async () => {}),
}));

vi.mock("@/lib/services/screening/run-record", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/screening/run-record")>()),
  ...mockRunRecord,
}));
const mockEstimate = vi.hoisted(() => ({
  estimateForRecord: vi.fn(async () => ({ papers: 2, cost_usd: { low: 1, mid: 2, high: 3 } })),
}));
vi.mock("@/lib/services/screening/estimate", () => mockEstimate);

import { POST } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

const study = {
  parameters: {
    inclusionCriteria: [{ criterion: "IC1" }],
    exclusionCriteria: [{ criterion: "EC1" }],
  },
  researchQuestions: [{ question: "RQ1" }],
};

function makeSource(id: string, title: string) {
  return {
    id,
    importBatchId: "batch-1",
    title,
    authors: [],
    publicationDate: null,
    venue: null,
    doi: null,
    abstract: "An abstract",
    originalUrl: null,
    study,
  };
}

const sourceA = makeSource("s1", "Paper A");
const sourceB = makeSource("s2", "Paper B");

function makeRequest(sourceIds: string[], trigger?: string): NextRequest {
  return new NextRequest("http://localhost:3000/api/studies/study-1/import/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sourceIds, trigger }),
  });
}

/** A response from the screening service that arrives in the given pieces. */
function serviceResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

async function readEvents(response: Response) {
  const text = await response.text();
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

function screeningResult(isRelevant: boolean, reasoning: string) {
  return {
    is_relevant: isRelevant,
    confidence: 0.9,
    reasoning,
    inclusion_criteria: [],
    exclusion_criteria: [],
  };
}

describe("POST /api/studies/[id]/import/stream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPersistence.saveScreeningResult.mockResolvedValue(undefined);
  });

  it("does not screen a study without criteria", async () => {
    const none = { parameters: null, researchQuestions: [] };
    mockPrisma.source.findMany.mockResolvedValue([{ ...sourceA, study: none }]);
    const service = vi.fn();
    vi.stubGlobal("fetch", service);
    const response = await POST(makeRequest(["s1"]), routeParams);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("no inclusion or exclusion criteria yet");
    expect(service).not.toHaveBeenCalled();
    expect(mockRunRecord.startRunRecord).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves a result whose line arrives split across network chunks", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA, sourceB]);
    // Long reasons make a line of several kilobytes, as real votes do.
    const resultA = screeningResult(true, "a".repeat(5000));
    const resultB = screeningResult(false, "b".repeat(300));
    const lineA = JSON.stringify({ type: "progress", index: 0, total: 2, result: resultA });
    const lineB = JSON.stringify({ type: "progress", index: 1, total: 2, result: resultB });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          serviceResponse([
            lineA.slice(0, 100),
            lineA.slice(100, 3000),
            lineA.slice(3000) + "\n" + lineB.slice(0, 50),
            lineB.slice(50) + "\n",
          ]),
        ),
    );

    const response = await POST(makeRequest(["s1", "s2"]), routeParams);
    const events = await readEvents(response);

    expect(mockPersistence.saveScreeningResult).toHaveBeenCalledTimes(2);
    expect(mockPersistence.saveScreeningResult).toHaveBeenNthCalledWith(
      1,
      sourceA,
      resultA,
      "run-1",
    );
    expect(mockPersistence.saveScreeningResult).toHaveBeenNthCalledWith(
      2,
      sourceB,
      resultB,
      "run-1",
    );
    expect(events.map((event) => [event.type, event.index])).toEqual([
      ["progress", 0],
      ["progress", 1],
    ]);
  });

  it("stores the replies of the models and keeps them out of the progress events", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA]);
    const vote = { provider: "fake", decision: true, confidence: 0.9, reply: '{"answer": "yes"}' };
    const result = {
      ...screeningResult(true, "fits"),
      inclusion_criteria: [{ criterion: "IC1", voting_details: { votes: [vote] } }],
    };
    const line = JSON.stringify({ type: "progress", index: 0, total: 1, result });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(serviceResponse([line + "\n"])));

    const events = await readEvents(await POST(makeRequest(["s1"]), routeParams));

    expect(mockPersistence.saveScreeningResult).toHaveBeenCalledWith(sourceA, result, "run-1");
    const sent = events[0].result.inclusion_criteria[0].voting_details.votes[0];
    expect(sent).toEqual({ provider: "fake", decision: true, confidence: 0.9 });
  });

  it("tells the browser about a result that could not be saved", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA]);
    mockPersistence.saveScreeningResult.mockRejectedValueOnce(new Error("database down"));
    const line = JSON.stringify({
      type: "progress",
      index: 0,
      total: 1,
      result: screeningResult(true, "fits"),
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(serviceResponse([line + "\n"])));

    const response = await POST(makeRequest(["s1"]), routeParams);
    const events = await readEvents(response);

    expect(events).toEqual([
      {
        type: "error",
        index: 0,
        total: 1,
        error: "A screening result could not be saved.",
      },
    ]);
  });

  it("skips an unreadable line and goes on with the next one", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA]);
    const result = screeningResult(false, "off topic");
    const line = JSON.stringify({ type: "progress", index: 0, total: 1, result });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(serviceResponse(["not json\n", line + "\n"])));

    const response = await POST(makeRequest(["s1"]), routeParams);
    const events = await readEvents(response);

    expect(mockPersistence.saveScreeningResult).toHaveBeenCalledWith(sourceA, result, "run-1");
    expect(events.map((event) => event.type)).toEqual(["progress"]);
  });

  it("registers the run while it goes on and removes it at the end", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA]);
    const line = JSON.stringify({
      type: "progress",
      index: 0,
      total: 1,
      result: screeningResult(true, "fits"),
    });
    // The service sends one result and keeps its stream open until close() is called
    let close = () => {};
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(line + "\n"));
        close = () => controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 200 })));

    const response = await POST(makeRequest(["s1"]), routeParams);
    expect(liveScreeningRuns("study-1")).toEqual([
      expect.objectContaining({ sourceIds: ["s1"], total: 1 }),
    ]);

    close();
    await readEvents(response);
    expect(liveScreeningRuns("study-1")).toEqual([]);
  });

  it("refuses papers that a running screening is working on", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA, sourceB]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const run = startScreeningRun("study-1", ["s2"]);

    const response = await POST(makeRequest(["s1", "s2"]), routeParams);

    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/1 of these papers are being screened/);
    expect(fetchMock).not.toHaveBeenCalled();
    endScreeningRun(run.id);
  });

  it("keeps a record of the run: trigger, criteria, outcomes and its end", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA, sourceB]);
    mockPersistence.saveScreeningResult.mockResolvedValueOnce("include");
    const usage = [
      {
        provider: "claude",
        model: "haiku",
        calls: 2,
        input_tokens: 800,
        output_tokens: 200,
        reasoning_tokens: 0,
        served: [],
      },
    ];
    const lines = [
      JSON.stringify({
        type: "progress",
        index: 0,
        total: 2,
        result: { ...screeningResult(true, "fits"), usage },
      }),
      JSON.stringify({ type: "error", index: 1, total: 2, error: "timeout" }),
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(serviceResponse([lines.join("\n") + "\n"])));

    const response = await POST(makeRequest(["s1", "s2"], "resume"), routeParams);
    await readEvents(response);

    expect(mockRunRecord.startRunRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        studyId: "study-1",
        stage: "SCREENING",
        trigger: "resume",
        paperCount: 2,
        criteria: expect.objectContaining({ researchQuestions: expect.any(Array) }),
        // The estimate worked out for these papers just before the start
        estimate: expect.objectContaining({ papers: 2 }),
      }),
    );
    expect(mockEstimate.estimateForRecord).toHaveBeenCalledWith("study-1", "SCREENING", [
      "s1",
      "s2",
    ]);
    // The usage so far goes with every count
    expect(mockRunRecord.countRunOutcome.mock.calls).toEqual([
      ["run-1", "include", usage],
      ["run-1", "failed", usage],
    ]);
    // Why the one paper was not judged stays with the run
    expect(mockRunRecord.finishRunRecord).toHaveBeenCalledWith("run-1", 2, 2, "timeout");
  });

  const line = (event: object) => JSON.stringify(event) + "\n";
  const sourceC = makeSource("s3", "Paper C");

  it("ends with the reason when a provider answers no more", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA, sourceB, sourceC]);
    mockPersistence.saveScreeningResult.mockResolvedValueOnce("include");
    const reason = "OpenAI answers no more: the account has no credit left.";
    const usage = [{ provider: "openai", model: "terra", calls: 4, input_tokens: 90 }];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          serviceResponse([
            line({ type: "progress", index: 0, total: 3, result: screeningResult(true, "fits") }),
            line({ type: "error", index: 1, total: 3, error: reason, trouble: "lasting", usage }),
            line({ type: "stopped", reason, left: 1 }),
          ]),
        ),
    );

    const events = await readEvents(await POST(makeRequest(["s1", "s2", "s3"]), routeParams));

    expect(events.map((event) => event.type)).toEqual(["progress", "error", "stopped"]);
    expect(events[2]).toEqual({ type: "stopped", reason, left: 1 });
    expect(mockRunRecord.finishRunRecord).toHaveBeenCalledWith("run-1", 2, 3, reason);
    // The calls about the paper that was not judged are billed as well
    expect(mockRunRecord.countRunOutcome).toHaveBeenLastCalledWith("run-1", "failed", [
      expect.objectContaining({ model: "terra", calls: 4, input_tokens: 90 }),
    ]);
  });

  it("tells when the python service ends in the middle", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA, sourceB]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const started = new TextEncoder().encode(line({ type: "started", index: 0, total: 2 }));
    let read = 0;
    const broken = new ReadableStream({
      pull(controller) {
        if (read++ === 0) controller.enqueue(started);
        else controller.error(new Error("terminated"));
      },
    });
    for (const body of [broken, new Response(started).body]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 200 })));
      const events = await readEvents(await POST(makeRequest(["s1", "s2"]), routeParams));
      const reason = expect.stringContaining("The python service ended");
      expect(events.at(-1)).toEqual({ type: "stopped", reason, left: 2 });
      expect(mockRunRecord.finishRunRecord).toHaveBeenLastCalledWith("run-1", 0, 2, reason);
    }
    expect(liveScreeningRuns("study-1")).toEqual([]);
  });

  it("starts nothing without the python service", async () => {
    mockPrisma.source.findMany.mockResolvedValue([sourceA]);
    const setup = await mockRunRecord.currentSetup();
    mockRunRecord.currentSetup.mockResolvedValueOnce({ ...setup, config: null });
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    // Neither when it is away from the start, nor when it goes just before the screening
    for (const calls of [0, 1]) {
      const response = await POST(makeRequest(["s1"]), routeParams);
      expect(response.status).toBe(502);
      expect((await response.json()).error).toContain("The python service does not answer");
      expect(fetchMock).toHaveBeenCalledTimes(calls);
    }
    expect(mockRunRecord.startRunRecord).not.toHaveBeenCalled();
  });
});
