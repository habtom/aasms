import { describe, it, expect } from "vitest";
import { median, nextOpen, timeLeft, type ReadingPaper } from "./reading";

const paper = (
  decision: ReadingPaper["decision"],
  seconds: number | null = null,
): ReadingPaper => ({
  id: "x",
  decision,
  reason: null,
  note: null,
  seconds,
});

describe("nextOpen", () => {
  it("finds the next paper without a decision, going round once", () => {
    const papers = [paper(null), paper("INCLUDE"), paper(null), paper("EXCLUDE")];
    expect(nextOpen(papers)).toBe(0);
    expect(nextOpen(papers, 0)).toBe(2);
    expect(nextOpen(papers, 2)).toBe(0);
    expect(nextOpen([paper("INCLUDE")], 0)).toBeNull();
    expect(nextOpen([])).toBeNull();
  });
});

describe("timeLeft", () => {
  it("goes by the median time, once three papers are read", () => {
    const read = [paper("INCLUDE", 30), paper("EXCLUDE", 60), paper("EXCLUDE", 600)];
    expect(median([30, 600, 60])).toBe(60);
    expect(timeLeft([...read, ...Array(20).fill(paper(null))])).toBe("about 20 min left");
    expect(timeLeft([read[0], paper(null)])).toBeNull();
    expect(timeLeft(read)).toBeNull();
    expect(timeLeft([...read, ...Array(120).fill(paper(null))])).toBe("about 2.0 hours left");
  });
});
