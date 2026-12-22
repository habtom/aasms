import { beforeEach, describe, expect, it, vi } from "vitest";
import { runInBackground } from "./background-run";
import type { ModelUsage } from "./usage";

const stored: { outcomes: string[]; usage: ModelUsage[]; closed: [number, number] | null } = {
  outcomes: [],
  usage: [],
  closed: null,
};
let failing = 0;
let writes = 0;

vi.mock("./run-record", () => ({
  countRunOutcome: async (_id: string, outcome: string, usage: ModelUsage[]) => {
    const taken = usage.map((entry) => ({ ...entry }));
    // The first write takes the longest
    await new Promise((resolve) => setTimeout(resolve, writes++ === 0 ? 30 : 0));
    if (failing-- > 0) throw new Error("no connection");
    stored.outcomes.push(outcome);
    stored.usage = taken;
  },
  finishRunRecord: async (_id: string, handled: number, papers: number) => {
    stored.closed = [handled, papers];
  },
}));

const used = [{ provider: "fake", model: "fake", calls: 1, input_tokens: 100, output_tokens: 10 }];
const work = (papers: string[]) =>
  runInBackground({
    runId: "run",
    studyId: "study",
    kind: "classification",
    papers,
    idOf: (paper) => paper,
    concurrency: 3,
    handle: async (paper) => {
      if (paper === "broken") throw new Error("no reply");
      return { outcome: "include", usage: used };
    },
  });

beforeEach(() => {
  Object.assign(stored, { outcomes: [], usage: [], closed: null });
  failing = 0;
  writes = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a run that works on several papers at a time", () => {
  it("stores what all of them used, in whatever order they end", async () => {
    await work(["a", "b", "broken", "c"]);
    expect(stored.outcomes.sort()).toEqual(["failed", "include", "include", "include"]);
    expect(stored.usage).toMatchObject([{ model: "fake", calls: 3, input_tokens: 300 }]);
    expect(stored.closed).toEqual([4, 4]);
  });

  it("goes on counting after a write that failed", async () => {
    failing = 1;
    await work(["a", "b"]);
    expect(stored.outcomes).toEqual(["include"]);
    expect(stored.usage).toMatchObject([{ calls: 2 }]);
  });
});
