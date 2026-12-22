import { SAMPLE_MEDIAN, SAMPLE_UPPER_QUARTER } from "@/lib/method-checklist";
import type { MethodChecklist } from "@/lib/services/method/checklist";
import { cn } from "@/lib/utils";

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** The share of the actions taken, next to that of published studies, and the five scores. */
export function Scores({ checklist }: { checklist: MethodChecklist }) {
  const { taken, actions, ratio, scores } = checklist;
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm">
          <span className="text-2xl font-semibold tabular-nums" data-testid="method-ratio">
            {percent(ratio)}
          </span>{" "}
          of the actions: {taken} of {actions.length}
        </p>
        <div className="relative mt-3 h-2.5 rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: percent(ratio) }}
          />
          {[SAMPLE_MEDIAN, SAMPLE_UPPER_QUARTER].map((mark) => (
            <span
              key={mark}
              className="absolute -bottom-1 -top-1 w-0.5 bg-amber-500"
              style={{ left: percent(mark) }}
            />
          ))}
        </div>
        <p className="mt-2 max-w-3xl text-xs text-muted-foreground">
          The marks are the 52 mapping studies that Petersen et al. looked at: half of them took
          more than {percent(SAMPLE_MEDIAN)} of the actions, a quarter more than{" "}
          {percent(SAMPLE_UPPER_QUARTER)}. More is not always better, as they say themselves: take
          what makes this study more reliable, and tell the reader what you left out.
        </p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {scores.map((s) => (
          <div key={s.key} className="rounded-lg border p-3">
            <dt className="text-xs text-muted-foreground">{s.label}</dt>
            <dd>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-lg font-semibold tabular-nums">
                  {s.score} of {s.max}
                </span>
                <span className="flex gap-0.5" aria-hidden>
                  {Array.from({ length: s.max }, (_, i) => (
                    <span
                      key={i}
                      className={cn(
                        "h-1.5 w-4 rounded-full",
                        i < s.score ? "bg-primary" : "bg-muted-foreground/25",
                      )}
                    />
                  ))}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{s.meaning}</p>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
