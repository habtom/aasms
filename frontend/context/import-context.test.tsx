import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ImportProvider, useImport } from "./import-context";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let context: ReturnType<typeof useImport>;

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

    await act(async () => {
      await context.resumeScreening("study-1", ["a", "b", "c"]);
    });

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
    expect(toast.error).toHaveBeenCalledWith("Screening Failed", {
      description: "2 of these papers are being screened right now.",
    });
  });
});
