import { describe, it, expect } from "vitest";
import { tallyText, tallyVotes, voteAnswer } from "./votes";

describe("voteAnswer", () => {
  it("reads yes, no, unclear and failed", () => {
    expect(voteAnswer({ decision: true })).toBe("yes");
    expect(voteAnswer({ decision: false })).toBe("no");
    expect(voteAnswer({ decision: null })).toBe("unclear");
    expect(voteAnswer({ decision: null, error: "timeout" })).toBe("failed");
  });

  it("reads a failed vote from before votes could be unclear", () => {
    expect(voteAnswer({ decision: false, error: "timeout" })).toBe("failed");
  });
});

describe("tallyVotes", () => {
  it("counts the answers and leaves out those nobody gave", () => {
    const tally = tallyVotes([
      { decision: true },
      { decision: null },
      { decision: null },
      { decision: false, error: "x" },
    ]);
    expect(tally).toEqual({ yes: 1, no: 0, unclear: 2, failed: 1, total: 4 });
    expect(tallyText(tally)).toBe("1 yes, 2 unclear, 1 failed");
  });
});
