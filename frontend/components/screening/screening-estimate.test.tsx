import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestError } from "@/lib/client";
import { cannotStart, EstimateBody, estimateNotes } from "./screening-estimate";
import { needsConsent } from "./fixed-setup";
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
      "OpenAI's limit sets the pace: 200,000 tokens a minute, the default in " +
        "python-service/src/core/rate_limiter.py; your account may allow more, which the " +
        "setup check's model test reads. Every call counts its reply cap of 4,000 tokens.",
    );
    const fromAccount = estimateNotes(
      estimate({ bottleneck: { ...estimate().bottleneck!, source: "account" } }),
    );
    expect(fromAccount[0]).toMatch(/90% of what the provider reports for your account\./);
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

describe("before a screening starts", () => {
  const body = (data?: ScreeningEstimate, error: Error | null = null) =>
    renderToStaticMarkup(<EstimateBody query={{ isLoading: false, error, data }} />);
  const asks = {
    researchQuestions: ["Which agents plan?"],
    inclusionCriteria: ["It plans", "IC4: It is hybrid"],
    exclusionCriteria: ["An editorial"],
  };

  it("shows what every paper is asked, under the names of the results", () => {
    const html = body(estimate({ asks }));
    expect(html).toContain("with 1 research question");
    for (const text of [">I1<", ">It plans<", ">IC4<", ">It is hybrid<", ">E1<"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("No inclusion criterion is saved");
  });

  it("warns when no inclusion criterion is saved", () => {
    expect(body(estimate({ asks: { ...asks, inclusionCriteria: [] } }))).toContain(
      "No inclusion criterion is saved",
    );
  });

  it("does not start without criteria, but does without an estimate", () => {
    const refused = new RequestError("The study has no criteria yet.", 409, {});
    expect(cannotStart({ error: refused })).toBe(true);
    expect(body(undefined, refused)).not.toContain("You can still start");
    const down = new RequestError("The python service did not answer", 502, {});
    expect(cannotStart({ error: down })).toBe(false);
    expect(body(undefined, down)).toContain("You can still start");
  });
});

describe("a screening of a study that has fixed its set-up", () => {
  const fixedAt = "2027-01-05T12:00:00.000Z";
  const cheaper = {
    fixId: "fix-1",
    fixedAt,
    differences: [{ what: "Model of OpenAI", fixed: "gpt-6.1-terra", here: "gpt-6-luna" }],
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

  it("says that it screens the same way, and starts as any other", () => {
    const same = estimate({ setup: { fixId: "fix-1", fixedAt, differences: [] } });
    const html = renderToStaticMarkup(
      <EstimateBody query={{ isLoading: false, error: null, data: same }} />,
    );
    expect(text(html)).toContain("The same set-up as fixed for this study on 5 Jan 2027.");
    expect(html).not.toContain("checkbox");
    expect(needsConsent({ data: same })).toBe(false);
  });

  it("names what it would do otherwise, and waits for a yes", () => {
    const data = estimate({ setup: cheaper });
    const html = renderToStaticMarkup(
      <EstimateBody
        query={{ isLoading: false, error: null, data }}
        consent={{ agreed: false, onChange: () => {} }}
      />,
    );
    expect(text(html)).toContain(
      "This screening would differ from the set-up fixed for this study on 5 Jan 2027:",
    );
    expect(text(html)).toContain("Model of OpenAI: now gpt-6-luna, fixed gpt-6.1-terra");
    expect(text(html)).toContain("Screen with this other set-up all the same");
    expect(html).toContain('role="checkbox"');
    expect(needsConsent({ data })).toBe(true);
  });

  it("needs no yes where nothing is fixed, or no estimate came", () => {
    expect(needsConsent({ data: estimate() })).toBe(false);
    expect(needsConsent({ data: estimate({ setup: null }) })).toBe(false);
    expect(needsConsent({ data: undefined })).toBe(false);
  });
});
