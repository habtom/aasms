import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ImportProvider as Provider, useImport } from "./import-context";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let context: ReturnType<typeof useImport>;
let queryClient: QueryClient;

// Two studies loaded before the import
beforeEach(() => {
  queryClient = new QueryClient();
  queryClient.setQueryData(["study", "study-1"], { sources: [] });
  queryClient.setQueryData(["study", "study-2"], { sources: [] });
});

/** The provider as the app mounts it. */
function ImportProvider({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <Provider>{children}</Provider>
    </QueryClientProvider>
  );
}
const outOfDate = (studyId: string) => queryClient.getQueryState(["study", studyId])?.isInvalidated;

/** Hands the context's latest value to the test after each render. */
function Probe({ onValue }: { onValue: (value: ReturnType<typeof useImport>) => void }) {
  const value = useImport();
  useEffect(() => {
    onValue(value);
  });
  return null;
}

function result(isRelevant: boolean) {
  return {
    is_relevant: isRelevant,
    confidence: 0.9,
    reasoning: "",
    inclusion_criteria: [],
    exclusion_criteria: [],
  };
}

describe("resumeScreening", () => {
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(
        <ImportProvider>
          <Probe
            onValue={(value) => {
              context = value;
            }}
          />
        </ImportProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("screens the papers left behind and counts the results", async () => {
    const events = [
      { type: "progress", index: 0, total: 3, result: result(true) },
      { type: "progress", index: 1, total: 3, result: result(false) },
      { type: "error", index: 2, total: 3, error: "timeout" },
    ];
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    expect(outOfDate("study-1")).toBe(false);
    await act(async () => {
      await context.resumeScreening("study-1", ["a", "b", "c"]);
    });
    // What the pages had loaded about this study is out of date now
    expect(outOfDate("study-1")).toBe(true);
    expect(outOfDate("study-2")).toBe(false);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/studies/study-1/import/stream",
      expect.objectContaining({
        body: JSON.stringify({ sourceIds: ["a", "b", "c"], trigger: "resume" }),
      }),
    );
    expect(context.mode).toBe("resume");
    expect(context.status).toBe("complete");
    expect(context.batchId).toBeNull();
    expect(context.progress).toMatchObject({
      total: 3,
      processed: 3,
      included: 1,
      excluded: 1,
      errors: 1,
    });
  });

  it("shows why the server refused to screen", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: "2 of these papers are being screened right now." }),
            { status: 409 },
          ),
        ),
    );

    await act(async () => {
      await context.resumeScreening("study-1", ["a", "b"]);
    });

    expect(context.status).toBe("error");
    expect(context.problem).toBe("2 of these papers are being screened right now.");
    expect(toast.error).toHaveBeenCalledWith("Screening failed");
  });

  it("says why a screening ended early, until the next one starts", async () => {
    const reason = "OpenAI answers no more: the account has no credit left.";
    const events = [
      { type: "progress", index: 0, total: 3, result: result(true) },
      { type: "error", index: 1, total: 3, error: reason },
      { type: "stopped", reason, left: 1 },
    ];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n"));
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      await context.resumeScreening("study-1", ["a", "b", "c"]);
    });
    expect(context.status).toBe("stopped");
    expect(context.problem).toBe(reason);
    expect(context.offeredOn).toBe("Sources");
    expect(context.progress).toMatchObject({ total: 3, processed: 2, included: 1, errors: 1 });
    expect(toast.success).not.toHaveBeenCalled();
    // The Sources page can say it, and offer the papers that are left
    expect(outOfDate("study-1")).toBe(true);

    const done = { type: "progress", index: 0, total: 1, result: result(true) };
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(done) + "\n"));
    await act(async () => {
      const again = { trigger: "again", offeredOn: "Screening" } as const;
      await context.resumeScreening("study-1", ["c"], null, again);
    });
    expect([context.status, context.problem]).toEqual(["complete", null]);
    expect(context.offeredOn).toBe("Screening");
    expect(JSON.parse(fetchMock.mock.lastCall![1].body)).toEqual({
      sourceIds: ["c"],
      trigger: "again",
    });
  });

  it("says that the screening may go on when the connection breaks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const body = new ReadableStream({ pull: (c) => c.error(new TypeError("network error")) });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
    await act(async () => {
      await context.resumeScreening("study-1", ["a"]);
    });
    expect(context.status).toBe("error");
    expect(context.problem).toMatch(/connection to the app was lost.*may go on/);
  });
});

describe("the cost of a screening", () => {
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(
        <ImportProvider>
          <Probe
            onValue={(value) => {
              context = value;
            }}
          />
        </ImportProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  const estimate = {
    models: [{ model: "claude-haiku-4-5", price: { input: 1, output: 5 } }],
    cost_usd: { low: 0.5, mid: 1, high: 2 },
  };
  const usage = [
    {
      provider: "claude",
      model: "claude-haiku-4-5",
      calls: 2,
      input_tokens: 100_000,
      output_tokens: 20_000,
      reasoning_tokens: 0,
    },
  ];

  it("adds up what the papers cost at the prices of the estimate", async () => {
    const events = [
      { type: "progress", index: 0, total: 2, result: { ...result(true), usage } },
      { type: "progress", index: 1, total: 2, result: { ...result(false), usage } },
    ];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", { status: 200 }),
        ),
    );

    await act(async () => {
      await context.resumeScreening("study-1", ["a", "b"], estimate as never);
    });

    // Each paper: 0.1 + 0.1 dollars
    expect(context.progress.costUsd).toBeCloseTo(0.4, 10);
    expect(context.progress.expectedCostUsd).toBe(1);
  });
});

describe("an import waits for the screening to be confirmed", () => {
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(
        <ImportProvider>
          <Probe
            onValue={(value) => {
              context = value;
            }}
          />
        </ImportProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  const imported = () =>
    new Response(JSON.stringify({ newSourceIds: ["a", "b"], batchId: "batch-1" }), {
      status: 200,
    });

  it("screens nothing until it is confirmed, then screens the new papers", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(imported());
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      await context.startImport("study-1", new FormData());
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(context.status).toBe("confirming");
    expect(context.isImporting).toBe(false);
    expect(context.pendingScreening).toEqual({
      studyId: "study-1",
      sourceIds: ["a", "b"],
      fetchPdfs: false,
    });

    const events = [
      { type: "progress", index: 0, total: 2, result: result(true) },
      { type: "progress", index: 1, total: 2, result: result(false) },
    ];
    fetchMock.mockResolvedValueOnce(
      new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n", { status: 200 }),
    );

    await act(async () => {
      await context.confirmScreening(null);
    });

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/studies/study-1/import/stream",
      expect.objectContaining({
        body: JSON.stringify({ sourceIds: ["a", "b"], trigger: "import" }),
      }),
    );
    expect(context.status).toBe("complete");
    expect(context.pendingScreening).toBeNull();
    expect(context.progress).toMatchObject({ processed: 2, included: 1, excluded: 1 });
  });

  const screened = () =>
    new Response(
      [true, false]
        .map((kept, index) => ({ type: "progress", index, total: 2, result: result(kept) }))
        .map((event) => JSON.stringify(event))
        .join("\n") + "\n",
      { status: 200 },
    );
  const importAndScreen = async (fetchMock: ReturnType<typeof vi.fn>) => {
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => {
      await context.startImport("study-1", new FormData(), { fetchPdfs: true });
    });
    await act(async () => {
      await context.confirmScreening(null);
    });
  };

  it("has the server look for the PDFs of the papers that passed, and does not wait for it", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(imported())
      .mockResolvedValueOnce(screened())
      .mockResolvedValueOnce(Response.json({ papers: 1 }, { status: 202 }));
    await importAndScreen(fetchMock);

    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/studies/study-1/pdfs/search",
      expect.objectContaining({ body: JSON.stringify({ sourceIds: ["a", "b"] }) }),
    );
    expect(context.status).toBe("complete");
    expect(context.progress).toMatchObject({ included: 1, pdfsLookedFor: 1 });
  });

  it("keeps the import when the search for PDFs does not start", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(imported())
      .mockResolvedValueOnce(screened())
      .mockResolvedValueOnce(Response.json({ error: "Running already" }, { status: 409 }));
    await importAndScreen(fetchMock);

    expect(context.status).toBe("complete");
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not be started/), {
      description: "Running already",
    });
  });

  it("leaves the papers unscreened when the screening is put off, and needs no PDFs yet", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(imported());
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      await context.startImport("study-1", new FormData(), { fetchPdfs: true });
    });
    await act(async () => {
      await context.postponeScreening();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(context.status).toBe("complete");
    expect(context.progress).toMatchObject({ processed: 0, postponed: 2, pdfsLookedFor: 0 });
  });
});
