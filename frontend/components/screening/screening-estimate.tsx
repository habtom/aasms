"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { needsConsent, SetupNote } from "@/components/screening/fixed-setup";
import { RequestError, saidBy, sendJson } from "@/lib/client";
import { criterionName } from "@/lib/plain-verdict";
import type { StudyCriteria } from "@/lib/services/screening/criteria";
import type { EstimateStage, ScreeningEstimate } from "@/lib/services/screening/estimate";
import { formatMinutes, formatTokens, formatUsd } from "@/lib/services/screening/usage";

const PROVIDER_NAME: Record<string, string> = {
  openai: "OpenAI",
  claude: "Anthropic",
  gemini: "Google",
};

/** Asks the server what screening these papers should cost and take. */
export function useScreeningEstimate(
  studyId: string,
  stage: EstimateStage,
  sourceIds: string[] | undefined,
  enabled: boolean,
) {
  return useQuery<ScreeningEstimate, Error>({
    queryKey: ["screening-estimate", studyId, stage, sourceIds?.length ?? 0, sourceIds?.[0]],
    enabled,
    retry: false,
    // Counted anew each time: the criteria or the models may have changed since
    staleTime: 0,
    gcTime: 0,
    meta: { shown: true },
    queryFn: () =>
      sendJson<ScreeningEstimate>("POST", `/api/studies/${studyId}/screening-estimate`, {
        stage,
        sourceIds,
      }),
  });
}

/** The lines that say what an estimate rests on and where it may be off. */
export function estimateNotes(estimate: ScreeningEstimate): string[] {
  const notes: string[] = [];
  if (estimate.test_mode) notes.push("Test mode: fake models, nothing is charged.");

  if (estimate.time_basis === "rate_limit" && estimate.bottleneck) {
    const b = estimate.bottleneck;
    const source =
      b.source === "setting"
        ? "as set in python-service/.env"
        : b.source === "account"
          ? "90% of what the provider reports for your account"
          : "the default in python-service/src/core/rate_limiter.py; your account may allow " +
            "more, which the setup check's model test reads";
    notes.push(
      `${PROVIDER_NAME[b.provider] ?? b.provider}'s limit sets the pace: ` +
        `${formatTokens(b.per_minute)} ${b.limit} a minute, ${source}` +
        (b.limit === "tokens" && b.reply_cap_counted !== null
          ? `. Every call counts its reply cap of ${formatTokens(b.reply_cap_counted)} tokens.`
          : "."),
    );
  } else if (estimate.time_basis === "measured") {
    notes.push("The time comes from earlier runs with the same models.");
  } else {
    notes.push("The time assumes typical answer times; earlier runs will make it more precise.");
  }

  const guessed = estimate.models.filter((m) => m.output_basis === "default").map((m) => m.model);
  if (guessed.length > 0) {
    notes.push(
      `No earlier run of ${guessed.join(", ")} to measure: their output tokens are rough ` +
        "figures. Reasoning models bill their hidden reasoning as output, and its length varies.",
    );
  } else if (estimate.models.length > 0) {
    notes.push("Output tokens as measured in earlier runs.");
  }
  if (estimate.text_upper_bound) {
    notes.push(
      "Some PDFs are not read yet. Each counts as the longest text the analysis reads " +
        "(100,000 characters), so the cost is an upper bound.",
    );
  }
  if (estimate.unpriced_models.length > 0) {
    notes.push(
      `No price known for ${estimate.unpriced_models.join(", ")}: add it to MODEL_PRICES ` +
        "in python-service/.env. The cost leaves it out.",
    );
  }
  notes.push(`List prices of ${estimate.prices_as_of}, in US dollars.`);
  return notes;
}

const MODE_WORDS: Record<ScreeningEstimate["mode"], string> = {
  per_criterion: "one per criterion",
  all_criteria: "all criteria in one call",
  all_facets: "all facets in one call",
};

/** What every paper is asked: the criteria as they are saved, under the names of the results. */
function Asked({ asks }: { asks: StudyCriteria }) {
  const named = [
    ...asks.inclusionCriteria.map((text, i) => criterionName(text, "I", i, 120)),
    ...asks.exclusionCriteria.map((text, i) => criterionName(text, "E", i, 120)),
  ];
  return (
    <div className="space-y-1.5" data-testid="asked">
      <p className="text-xs text-muted-foreground">
        Asked about every paper, as saved under Parameters
        {asks.researchQuestions.length > 0 &&
          `, with ${asks.researchQuestions.length} research ${asks.researchQuestions.length === 1 ? "question" : "questions"}`}
        :
      </p>
      <dl className="max-h-32 space-y-1 overflow-y-auto rounded-md border px-3 py-2 text-xs">
        {named.map(({ label, text }) => (
          <div key={label + text} className="flex gap-2">
            <dt className="w-7 shrink-0 font-medium">{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {asks.inclusionCriteria.length === 0 && (
        <p className="flex items-start gap-2 text-xs text-amber-700">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
          No inclusion criterion is saved: every paper that is not excluded would be kept.
        </p>
      )}
    </div>
  );
}

/** Says yes to a screening whose set-up differs from the fixed one. */
export interface Consent {
  agreed: boolean;
  onChange: (agreed: boolean) => void;
}

/** Cost and time of a screening before it runs, by model. */
export function EstimateSummary({
  estimate,
  consent,
}: {
  estimate: ScreeningEstimate;
  consent?: Consent;
}) {
  const cost = estimate.cost_usd;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        {estimate.papers.toLocaleString("en-US")} {estimate.papers === 1 ? "paper" : "papers"},{" "}
        {estimate.calls.toLocaleString("en-US")} model {estimate.calls === 1 ? "call" : "calls"} (
        {MODE_WORDS[estimate.mode]}
        {estimate.voting ? ", every model votes" : ", one model"})
      </p>
      {estimate.asks && <Asked asks={estimate.asks} />}
      {estimate.setup && <SetupNote setup={estimate.setup} consent={consent} />}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">Cost</p>
          {cost ? (
            <>
              <p className="text-lg font-semibold">about {formatUsd(cost.mid)}</p>
              <p className="text-xs text-muted-foreground">
                {formatUsd(cost.low)} to {formatUsd(cost.high)}
              </p>
            </>
          ) : (
            <p className="text-lg font-semibold">unknown</p>
          )}
        </div>
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">Time</p>
          <p className="text-lg font-semibold">
            {estimate.minutes.mid >= 1 && "about "}
            {formatMinutes(estimate.minutes.mid)}
          </p>
          {estimate.minutes.high >= 1 && (
            <p className="text-xs text-muted-foreground">
              up to {formatMinutes(estimate.minutes.high)}
            </p>
          )}
        </div>
      </div>
      <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground">
        {estimateNotes(estimate).map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      {estimate.models.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">By model</summary>
          <table className="mt-2 w-full">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="font-normal">Model</th>
                <th className="font-normal text-right">Calls</th>
                <th className="font-normal text-right">Tokens in</th>
                <th className="font-normal text-right">Tokens out</th>
                <th className="font-normal text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {estimate.models.map((m) => (
                <tr key={`${m.provider}-${m.model}`}>
                  <td className="font-mono">{m.model}</td>
                  <td className="text-right tabular-nums">{formatTokens(m.calls)}</td>
                  <td className="text-right tabular-nums">{formatTokens(m.input_tokens.mid)}</td>
                  <td className="text-right tabular-nums">{formatTokens(m.output_tokens.mid)}</td>
                  <td className="text-right tabular-nums">
                    {m.cost_usd ? formatUsd(m.cost_usd.mid) : "no price"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

/** Whether the server refuses the screening itself, for example because the study has no criteria */
export const cannotStart = ({ error }: { error: Error | null }) =>
  error instanceof RequestError && error.status === 409;

type EstimateQuery = Pick<ReturnType<typeof useScreeningEstimate>, "isLoading" | "error" | "data">;

/**
 * The yes of the person to a screening that would differ from the fixed set-up. `waits` is
 * true as long as such a screening has not been agreed to: it must not start then.
 */
export function useSetupConsent(query: EstimateQuery) {
  const [agreed, setAgreed] = useState(false);
  return {
    consent: { agreed, onChange: setAgreed },
    waits: needsConsent(query) && !agreed,
    forget: () => setAgreed(false),
  };
}

/** The estimate, or why there is none; while it loads, a spinner. */
export function EstimateBody({ query, consent }: { query: EstimateQuery; consent?: Consent }) {
  if (query.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Working out the cost and time...
      </p>
    );
  }
  if (query.error || !query.data) {
    return (
      <p className="flex items-start gap-2 text-sm text-amber-700">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {cannotStart(query)
          ? query.error?.message
          : `No estimate: ${saidBy(query.error)} You can still start.`}
      </p>
    );
  }
  return <EstimateSummary estimate={query.data} consent={consent} />;
}

/**
 * Asks before a screening starts, with what it should cost and take. The screening
 * starts only on "Start"; closing the dialog starts nothing.
 */
export function ConfirmScreeningDialog({
  open,
  onOpenChange,
  studyId,
  stage,
  sourceIds,
  title,
  description,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studyId: string;
  stage: EstimateStage;
  sourceIds?: string[];
  title: string;
  description: string;
  onConfirm: (estimate: ScreeningEstimate | null) => void;
}) {
  const query = useScreeningEstimate(studyId, stage, sourceIds, open);
  const { consent, waits, forget } = useSetupConsent(query);
  const close = (next: boolean) => {
    // A yes holds for the dialog it was given in, not for the next one
    forget();
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <EstimateBody query={query} consent={consent} />
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            disabled={query.isLoading || cannotStart(query) || waits}
            onClick={() => {
              close(false);
              onConfirm(query.data ?? null);
            }}
          >
            Start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
