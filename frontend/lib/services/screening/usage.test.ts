import { describe, it, expect } from "vitest";
import {
  addUsage,
  formatMinutes,
  formatUsd,
  parseUsage,
  rerouted,
  usageCost,
  type ModelUsage,
} from "./usage";

const haiku: ModelUsage = {
  provider: "claude",
  model: "claude-haiku-4-5",
  calls: 13,
  input_tokens: 9_000,
  output_tokens: 2_600,
  reasoning_tokens: 0,
  served: ["claude-haiku-4-5-20251001"],
};
const mini: ModelUsage = {
  provider: "openai",
  model: "gpt-5-mini",
  calls: 13,
  input_tokens: 8_000,
  output_tokens: 11_000,
  reasoning_tokens: 8_500,
  served: [],
};

describe("usage", () => {
  it("keeps only well-formed entries", () => {
    expect(parseUsage(null)).toEqual([]);
    expect(parseUsage("x")).toEqual([]);
    expect(
      parseUsage([haiku, { provider: "x" }, null, { model: "m", calls: "3", input_tokens: -2 }]),
    ).toEqual([
      haiku,
      {
        provider: "",
        model: "m",
        calls: 0,
        input_tokens: 0,
        output_tokens: 0,
        reasoning_tokens: 0,
        served: [],
      },
    ]);
  });

  it("adds up the usage of papers per model, without changing either", () => {
    const first = [haiku];
    const total = addUsage(first, [haiku, mini]);

    expect(total).toEqual([
      {
        ...haiku,
        calls: 26,
        input_tokens: 18_000,
        output_tokens: 5_200,
      },
      mini,
    ]);
    expect(first).toEqual([haiku]);
    expect(addUsage([], undefined)).toEqual([]);
  });

  it("keeps every model version that answered", () => {
    const total = addUsage(
      [{ ...haiku, served: ["b"] }],
      [{ ...haiku, served: ["a", "b"] }, { ...haiku, served: [1, ""] }],
    );
    expect(total[0].served).toEqual(["a", "b"]);
  });

  it("names models a provider answered for with another model", () => {
    const gemini = {
      ...haiku,
      provider: "gemini",
      model: "gemini-3.7-flash",
      served: ["gemini-3.8-flash"],
    };
    const alias = { ...mini, model: "gpt-5-mini", served: ["gpt-5-mini-2025-08-07"] };
    expect(rerouted([haiku, gemini, alias])).toEqual([
      { model: "gemini-3.7-flash", served: "gemini-3.8-flash" },
    ]);
  });

  it("prices each model's tokens and names the models without a price", () => {
    const models = [
      { model: "claude-haiku-4-5", price: { input: 1, output: 5 } },
      { model: "gpt-5-mini", price: null },
    ];
    const cost = usageCost([haiku, mini], models);

    expect(cost.usd).toBeCloseTo((9_000 * 1 + 2_600 * 5) / 1_000_000, 10);
    expect(cost.unpriced).toEqual(["gpt-5-mini"]);
    expect(usageCost([haiku], undefined)).toEqual({ usd: 0, unpriced: ["claude-haiku-4-5"] });
  });

  it("writes amounts and durations plainly", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.004)).toBe("under $0.01");
    expect(formatUsd(3.456)).toBe("$3.46");
    expect(formatUsd(1234.4)).toBe("$1,234");
    expect(formatMinutes(0.4)).toBe("under a minute");
    expect(formatMinutes(1)).toBe("1 minute");
    expect(formatMinutes(42.4)).toBe("42 minutes");
    expect(formatMinutes(125)).toBe("2 h 05 min");
    expect(formatMinutes(179.8)).toBe("3 h 00 min");
  });
});
