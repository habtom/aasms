import { describe, it, expect, beforeEach } from "vitest";
import {
  LEFT_BEHIND_AFTER_MS,
  SCREENING_STALL_MS,
  clearScreeningRuns,
  endScreeningRun,
  leftBehind,
  liveScreeningRuns,
  recordScreeningEvent,
  requestStop,
  isStopping,
  reserveRun,
  startScreeningRun,
} from "./screening-runs";

const now = Date.parse("2026-12-21T10:00:00Z");

describe("screening runs", () => {
  beforeEach(() => clearScreeningRuns());

  it("counts screened papers and ends", () => {
    const run = startScreeningRun("study-1", ["a", "b"], now);
    recordScreeningEvent(run.id, true, now + 1000);
    recordScreeningEvent(run.id, false, now + 2000);

    expect(liveScreeningRuns("study-1", now + 3000)).toEqual([
      expect.objectContaining({ total: 2, done: 1, lastEventAt: now + 2000 }),
    ]);
    expect(liveScreeningRuns("study-2", now + 3000)).toEqual([]);

    endScreeningRun(run.id);
    expect(liveScreeningRuns("study-1", now + 3000)).toEqual([]);
  });

  it("drops a run that sent nothing for too long", () => {
    startScreeningRun("study-1", ["a"], now);
    expect(liveScreeningRuns("study-1", now + SCREENING_STALL_MS - 1)).toHaveLength(1);
    expect(liveScreeningRuns("study-1", now + SCREENING_STALL_MS + 1)).toHaveLength(0);
  });
});

describe("one run of a kind at a time", () => {
  beforeEach(() => clearScreeningRuns());

  it("refuses a second start while the first is set up or running", () => {
    const release = reserveRun("study-1", "classification");
    expect(release).not.toBeNull();
    expect(reserveRun("study-1", "classification")).toBeNull();
    expect(reserveRun("study-1", "full_text")).not.toBeNull();
    expect(reserveRun("study-2", "classification")).not.toBeNull();
    startScreeningRun("study-1", ["a"], Date.now(), "run-1", "classification");
    release!();
    expect(reserveRun("study-1", "classification")).toBeNull();
    endScreeningRun("run-1");
    expect(reserveRun("study-1", "classification")).not.toBeNull();
  });

  it("asks only a run of that study to stop", () => {
    startScreeningRun("study-1", ["a"], Date.now(), "run-1", "full_text");
    expect(requestStop("study-2", "run-1")).toBe(false);
    expect(requestStop("study-1", "run-9")).toBe(false);
    expect(isStopping("run-1")).toBe(false);
    expect(requestStop("study-1", "run-1")).toBe(true);
    expect(isStopping("run-1")).toBe(true);
  });
});

describe("leftBehind", () => {
  const old = new Date(now - LEFT_BEHIND_AFTER_MS - 1000);
  const paper = (id: string, overrides = {}) => ({
    id,
    status: "ANALYZING_INCLUSION",
    updatedAt: old,
    screened: false,
    ...overrides,
  });

  beforeEach(() => clearScreeningRuns());

  it("finds waiting papers no live run is screening", () => {
    const run = startScreeningRun("study-1", ["in-run"], now);
    const ids = leftBehind(
      [
        paper("left"),
        paper("in-run"),
        paper("just-imported", { updatedAt: new Date(now - 1000) }),
        // Waiting in the full-text step, after the screening stored its result
        paper("full-text", { screened: true }),
        paper("done", { status: "EXCLUDED" }),
      ],
      [run],
      now,
    );
    expect(ids).toEqual(["left"]);
  });

  it("does not wait with papers that the last run was there for", () => {
    const papers = [
      paper("left", { updatedAt: new Date(now - 20_000) }),
      paper("imported-since", { updatedAt: new Date(now - 1000) }),
    ];
    expect(leftBehind(papers, [], now)).toEqual([]);
    expect(leftBehind(papers, [], now, new Date(now - 10_000))).toEqual(["left"]);
  });
});
