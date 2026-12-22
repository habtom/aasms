import Link from "next/link";
import { Check, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StudyStep } from "@/lib/services/study/progress-service";
import { cn } from "@/lib/utils";

/** The study's way through the mapping process: what is done, and what to do next. */
export function StudySteps({ studyId, steps }: { studyId: string; steps: StudyStep[] }) {
  return (
    <section aria-label="Progress of the study">
      <h2 className="mb-3 text-lg font-semibold">Where the study stands</h2>
      <ol className="divide-y rounded-lg border">
        {steps.map((step, i) => (
          <li
            key={step.key}
            data-testid={`step-${step.key}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
          >
            <span
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-medium",
                step.state === "done" && "border-green-600 bg-green-600 text-white",
                step.state === "active" && "border-primary text-primary",
                step.state === "waiting" && "text-muted-foreground",
              )}
            >
              {step.state === "done" ? <Check className="h-4 w-4" aria-label="done" /> : i + 1}
            </span>
            <div className="min-w-48 flex-1">
              <p
                className={cn(
                  "text-sm font-medium",
                  step.state === "waiting" && "text-muted-foreground",
                )}
              >
                {step.label}
                {step.optional && (
                  <span className="ml-1.5 font-normal text-muted-foreground">(optional)</span>
                )}
              </p>
              {step.detail && <p className="text-sm text-muted-foreground">{step.detail}</p>}
              {step.total !== null && step.total > 0 && step.state === "active" && (
                <div
                  className="mt-1.5 h-1.5 max-w-sm overflow-hidden rounded-full bg-muted"
                  aria-hidden
                >
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${((step.done ?? 0) / step.total) * 100}%` }}
                  />
                </div>
              )}
            </div>
            {step.next && (
              <Button asChild size="sm" variant={step.state === "active" ? "default" : "outline"}>
                <Link href={`/studies/${studyId}/${step.next.href}`}>
                  {step.next.text}
                  <ArrowRight className="ml-1.5 h-4 w-4" />
                </Link>
              </Button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
