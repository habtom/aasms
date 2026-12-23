import { beforeEach, describe, expect, it, vi } from "vitest";
import { FileWithoutText, PythonServiceError } from "@/lib/api-utils/source-preparation";
import { requestStop } from "@/lib/screening-runs";
import { runInBackground } from "./background-run";
import type { ModelUsage } from "./usage";

const stored: {
  outcomes: string[];
  usage: ModelUsage[];
  closed: [number, number, string | null] | null;
} = {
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
  finishRunRecord: async (_id: string, handled: number, papers: number, problem: string | null) => {
    stored.closed = [handled, papers, problem];
  },
}));

const used = [{ provider: "fake", model: "fake", calls: 1, input_tokens: 100, output_tokens: 10 }];
const work = (papers: string[], concurrency = 3) =>
  runInBackground({
    runId: "run",
    studyId: "study",
    kind: "classification",
    papers,
    idOf: (paper) => paper,
    concurrency,
    handle: async (paper) => {
      if (paper === "broken") throw new Error("no reply");
      if (paper === "no credit") {
        throw new PythonServiceError("OpenAI answers no more.", "lasting", used);
      }
      if (paper === "busy") throw new PythonServiceError("Google did not answer.", "passing");
      if (paper === "scan") throw new FileWithoutText("scan");
      if (paper === "stop") requestStop("study", "run");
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
    expect(stored.closed).toEqual([4, 4, "no reply"]);
  });

  it("stops at once when a provider will not answer until something is done", async () => {
    await work(["a", "no credit", "b", "c"], 1);
    expect(stored.outcomes).toEqual(["include", "failed"]);
    expect(stored.closed).toEqual([2, 4, "OpenAI answers no more."]);
    // The other models' answers about that paper are billed all the same
    expect(stored.usage).toMatchObject([{ calls: 2 }]);
  });

  it("stops after five papers in a row that nobody answered", async () => {
    const busy = (n: number) => Array<string>(n).fill("busy");
    await work([...busy(4), "a", ...busy(4), "broken", ...busy(4), "b"], 1);
    expect(stored.closed).toEqual([15, 15, "Google did not answer."]);
    await work([...busy(9), "a"], 1);
    expect(stored.closed).toEqual([5, 10, "Google did not answer."]);
  });

  it("says how many papers it could not ask about, since their files hold no text", async () => {
    await work(["a", "scan", "b"]);
    expect(stored.outcomes.sort()).toEqual(["failed", "include", "include"]);
    expect(stored.closed).toEqual([
      3,
      3,
      "1 paper was not screened: its stored file holds no text. It waits for a copy with text, or for a person.",
    ]);
    await work(["scan", "scan"]);
    expect(stored.closed?.[2]).toMatch(/^2 papers were not screened: their stored files hold/);
  });

  it("names what stopped it first, whatever came after", async () => {
    // A scan neither hides that a provider is away nor counts as an answer of one
    await work(["busy", "busy", "scan", "busy", "busy", "scan", "busy", "a"], 1);
    expect(stored.closed).toMatchObject([
      7,
      8,
      expect.stringMatching(/^Google did not answer\. 2 papers were not screened/),
    ]);
    // A run that a person stopped was not stopped by the files
    await work(["scan", "stop", "a", "b"], 1);
    expect(stored.closed).toEqual([2, 4, null]);
  });

  it("goes on counting after a write that failed", async () => {
    failing = 1;
    await work(["a", "b"]);
    expect(stored.outcomes).toEqual(["include"]);
    expect(stored.usage).toMatchObject([{ calls: 2 }]);
  });
});
