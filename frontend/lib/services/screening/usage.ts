/**
 * The tokens a screening used, per model, as the python service reports them with
 * every paper (`usage` in its result), and what they cost at the run's prices.
 */

export interface ModelUsage {
  provider: string;
  model: string;
  calls: number;
  input_tokens: number;
  /** Everything billed as output, reasoning and thinking included */
  output_tokens: number;
  /** The part of output_tokens spent on reasoning or thinking */
  reasoning_tokens: number;
  /**
   * The model versions the provider's answers named. A provider can route a retired
   * model id to a newer model (Google does), so these can differ from `model`.
   */
  served: string[];
}

/** USD per million input and output tokens */
export interface ModelPrice {
  input: number;
  output: number;
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/** The usable entries of a paper's usage; anything malformed is left out. */
export function parseUsage(value: unknown): ModelUsage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const { provider, model } = entry as Record<string, unknown>;
    if (typeof model !== "string" || !model) return [];
    const e = entry as Record<string, unknown>;
    return [
      {
        provider: typeof provider === "string" ? provider : "",
        model,
        calls: count(e.calls),
        input_tokens: count(e.input_tokens),
        output_tokens: count(e.output_tokens),
        reasoning_tokens: count(e.reasoning_tokens),
        served: Array.isArray(e.served)
          ? e.served.filter((s): s is string => typeof s === "string" && s.length > 0)
          : [],
      },
    ];
  });
}

/** The total of two usages, per model; neither is changed. */
export function addUsage(total: ModelUsage[], more: unknown): ModelUsage[] {
  const byModel = new Map<string, ModelUsage>();
  for (const entry of [...parseUsage(total), ...parseUsage(more)]) {
    const key = `${entry.provider}\u0000${entry.model}`;
    const sum = byModel.get(key);
    if (!sum) {
      byModel.set(key, { ...entry, served: [...entry.served].sort() });
    } else {
      sum.calls += entry.calls;
      sum.input_tokens += entry.input_tokens;
      sum.output_tokens += entry.output_tokens;
      sum.reasoning_tokens += entry.reasoning_tokens;
      sum.served = [...new Set([...sum.served, ...entry.served])].sort();
    }
  }
  return [...byModel.values()].sort((a, b) =>
    `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`),
  );
}

/**
 * What the usage cost at the given prices (by model). Models without a price are
 * named in `unpriced`, and their tokens are not in `usd`.
 */
export function usageCost(
  usage: unknown,
  models: { model: string; price?: ModelPrice | null }[] | null | undefined,
): { usd: number; unpriced: string[] } {
  const prices = new Map((models ?? []).map((m) => [m.model, m.price ?? null]));
  let usd = 0;
  const unpriced: string[] = [];
  for (const entry of parseUsage(usage)) {
    const price = prices.get(entry.model);
    if (!price) {
      if (entry.calls > 0) unpriced.push(entry.model);
      continue;
    }
    usd += (entry.input_tokens * price.input + entry.output_tokens * price.output) / 1_000_000;
  }
  return { usd, unpriced };
}

/**
 * Models that answered under another name than the one asked for: a provider routed
 * the model id elsewhere. A served name that extends the asked one (an alias resolved
 * to its dated version) is the same model.
 */
export function rerouted(usage: unknown): { model: string; served: string }[] {
  return parseUsage(usage).flatMap((entry) =>
    entry.served
      .filter((served) => !served.startsWith(entry.model))
      .map((served) => ({ model: entry.model, served })),
  );
}

/** "$0.42", "$12.30", "$140", or "under $0.01" */
export function formatUsd(usd: number): string {
  if (usd <= 0) return "$0.00";
  if (usd < 0.01) return "under $0.01";
  if (usd >= 100) return `$${Math.round(usd).toLocaleString("en-US")}`;
  return `$${usd.toFixed(2)}`;
}

/** "under a minute", "12 minutes", "2 h 05 min" */
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return "under a minute";
  if (minutes < 60) {
    const m = Math.round(minutes);
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes - h * 60);
  return m === 60 ? `${h + 1} h 00 min` : `${h} h ${String(m).padStart(2, "0")} min`;
}

/** "1,234,567" */
export function formatTokens(tokens: number): string {
  return Math.round(tokens).toLocaleString("en-US");
}
