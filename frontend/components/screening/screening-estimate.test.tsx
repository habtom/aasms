import { describe, it, expect } from "vitest";
import { estimateNotes } from "./screening-estimate";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";

function estimate(overrides: Partial<ScreeningEstimate> = {}): ScreeningEstimate {
  const range = { low: 1, mid: 2, high: 3 };
  return {
    stage: "screening",
    papers: 3000,
    mode: "per_criterion",
    voting: true,
    criteria: 13,
    calls_per_paper: 39,
    calls: 117_000,
    models: [
      {
        provider: "openai",
        model: "gpt-5-mini",
        calls: 39_000,
        input_tokens: range,
        output_tokens: range,
        output_basis: "measured",
        price: { input: 0.25, output: 2 },
        cost_usd: range,
        minutes_at_rate_limit: 600,
      },
    ],
    cost_usd: range,
    unpriced_models: [],
    minutes: { low: 480, mid: 600, high: 900 },
    time_basis: "rate_limit",
    bottleneck: {
      provider: "openai",
      model: "gpt-5-mini",
      limit: "tokens",
      per_minute: 200_000,
      reply_cap_counted: 4000,
    },
    concurrency: 5,
    text_upper_bound: false,
    prices_as_of: "2026-12-21",
    test_mode: false,
    reasoning_effort: null,
    ...overrides,
  };
}

describe("estimate notes", () => {
  it("names the limit that sets the pace and what each call counts", () => {
    const notes = estimateNotes(estimate());
    expect(notes[0]).toBe(
      "OpenAI's limit sets the pace: 200,000 tokens a minute in the python service " +
        "(src/core/rate_limiter.py), where every call counts its reply cap of 4,000 tokens.",
    );
    expect(notes).toContain("Output tokens as measured in earlier runs.");
    expect(notes.at(-1)).toBe("List prices of 2026-12-21, in US dollars.");
  });

  it("says which figures are rough, upper bounds or missing", () => {
    const base = estimate();
    const notes = estimateNotes(
      estimate({
        time_basis: "typical",
        bottleneck: null,
        models: [{ ...base.models[0], output_basis: "default" }],
        text_upper_bound: true,
        unpriced_models: ["my-model"],
        test_mode: true,
      }),
    );
    expect(notes[0]).toMatch(/^Test mode/);
    expect(notes.join(" ")).toMatch(/typical answer times/);
    expect(notes.join(" ")).toMatch(/No earlier run of gpt-5-mini/);
    expect(notes.join(" ")).toMatch(/upper bound/);
    expect(notes.join(" ")).toMatch(/No price known for my-model/);
  });
});
