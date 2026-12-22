import { describe, expect, it } from "vitest";
import { judgedBy, leftBy, screeningsOf, type RunPart } from "./run-parts";

const run = (id: string, overrides: Partial<RunPart> = {}): RunPart & { id: string } => ({
  id,
  trigger: "import",
  paperCount: 10,
  included: 4,
  excluded: 5,
  needsReview: 1,
  config: { mode: "per_criterion", promptFingerprint: "f", models: [{ model: "terra" }] },
  criteria: { inclusionCriteria: ["I1"], exclusionCriteria: [] },
  ...overrides,
});
const stopped = { included: 2, excluded: 1, needsReview: 0 };
const parts = (runs: (RunPart & { id: string })[]) =>
  screeningsOf(runs).map((s) => s.map((r) => r.id).join("+"));

describe("the parts of a screening", () => {
  it("counts what a run judged and what it left", () => {
    expect([judgedBy(run("a", stopped)), leftBy(run("a", stopped))]).toEqual([3, 7]);
  });

  it("joins a run that stopped with those that took up its papers", () => {
    const again = { trigger: "resume" };
    expect(
      parts([
        run("a", stopped),
        // Stopped at its first paper
        run("b", { ...again, paperCount: 7, included: 0, excluded: 0, needsReview: 0 }),
        // One paper that somebody added by hand
        run("one", { trigger: "single", paperCount: 1, included: 1, excluded: 0, needsReview: 0 }),
        run("c", { ...again, paperCount: 7, included: 6, excluded: 1, needsReview: 0 }),
      ]),
    ).toEqual(["a+b+c", "one"]);
  });

  it("keeps screenings apart that are not one", () => {
    // Nothing was left: the second run took papers whose screening had been put off
    expect(parts([run("a"), run("b", { trigger: "resume" })])).toEqual(["a", "b"]);
    // Everything once more, on purpose
    expect(parts([run("a", stopped), run("b", { trigger: "again" })])).toEqual(["a", "b"]);
    // Other criteria, prompts or models
    for (const change of [
      { criteria: { inclusionCriteria: ["I1, reworded"], exclusionCriteria: [] } },
      { config: { ...(run("a").config as object), promptFingerprint: "g" } },
      { config: { ...(run("a").config as object), models: [{ model: "sol" }] } },
    ]) {
      expect(parts([run("a", stopped), run("b", { trigger: "resume", ...change })])).toEqual([
        "a",
        "b",
      ]);
    }
    // What the run cost to know says nothing about its set-up
    const priced = { ...(run("a").config as object), models: [{ model: "terra", price: 1 }] };
    expect(parts([run("a", stopped), run("b", { trigger: "resume", config: priced })])).toEqual([
      "a+b",
    ]);
  });
});
