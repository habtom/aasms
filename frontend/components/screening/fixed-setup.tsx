"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Lock, LockOpen } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { getJson, sendJson } from "@/lib/client";
import type { RunSetup, SetupDifference } from "@/lib/fixed-setup";
import type {
  FixedElsewhere,
  FixedSetupView,
  SetupCheck,
} from "@/lib/services/screening/fixed-setup";
import { cn } from "@/lib/utils";

/** The fix in force, as the list of runs comes with it. */
export interface FixedSummary {
  id: string;
  runId: string | null;
  fixedAt: string;
  fixedByName: string | null;
  note: string | null;
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dayAndTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
export const fixedOn = (at: string) => day.format(new Date(at));

/** What differs, one line each: what, how it is here, and how it is fixed. */
export function Differences({ of, here = "here" }: { of: SetupDifference[]; here?: string }) {
  return (
    <ul className="space-y-1" data-testid="setup-differences">
      {of.map((d) => (
        <li key={d.what + d.here} className="break-words">
          <span className="font-medium">{d.what}:</span> {here} {d.here}, fixed {d.fixed}
        </li>
      ))}
    </ul>
  );
}

/** Fixing the set-up of a run, and lifting the fix; the pages that show either load anew. */
export function useFixing(studyId: string) {
  const queryClient = useQueryClient();
  const refresh = () => {
    for (const key of ["screening-runs", "fixed-setup"]) {
      queryClient.invalidateQueries({ queryKey: [key, studyId] });
    }
  };
  const fix = useMutation({
    mutationFn: (runId: string) =>
      sendJson("POST", `/api/studies/${studyId}/fixed-setup`, { runId }),
    onSuccess: refresh,
  });
  const take = useMutation({
    mutationFn: (fixId: string) =>
      sendJson("POST", `/api/studies/${studyId}/fixed-setup`, { fixId }),
    onSuccess: refresh,
  });
  const lift = useMutation({
    mutationFn: () => sendJson("DELETE", `/api/studies/${studyId}/fixed-setup`),
    onSuccess: refresh,
  });
  return { fix, take, lift };
}

/**
 * Whether the study has fixed the set-up of its screening, and whether a screening started
 * now would screen that way. Shown above the list of runs, where a run's set-up is fixed.
 * A study that has fixed nothing can take over what another study has fixed: the papers
 * of an update are screened with the set-up that a calibration measured in a study of its own.
 */
export function FixedSetupCard({
  studyId,
  fixed,
  hasRuns,
}: {
  studyId: string;
  /** undefined while the runs load */
  fixed: FixedSummary | null | undefined;
  /** Whether the study has a run whose set-up could be fixed */
  hasRuns: boolean;
}) {
  const { lift, take } = useFixing(studyId);
  const [lifting, setLifting] = useState(false);
  const { data } = useQuery({
    queryKey: ["fixed-setup", studyId, fixed?.id ?? null],
    queryFn: () =>
      getJson<{
        fixed: FixedSetupView | null;
        now: SetupCheck | null;
        elsewhere?: FixedElsewhere[];
      }>(`/api/studies/${studyId}/fixed-setup`),
    enabled: fixed !== undefined,
    refetchInterval: 60_000,
  });
  if (fixed === undefined) return null;

  if (fixed === null) {
    const elsewhere = data?.elsewhere ?? [];
    // A first study without a run has nothing to fix and nothing to take over
    if (!hasRuns && elsewhere.length === 0) return null;
    return (
      <div
        className="flex items-start gap-2 rounded-lg border px-4 py-3 text-sm"
        data-testid="fixed-setup"
      >
        <LockOpen className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="max-w-3xl space-y-2">
          <p>
            <span className="font-medium">No set-up is fixed.</span> Once the screening has been
            measured against a person, fix the set-up of that run with &quot;Fix this set-up&quot;
            in its row: its models and their settings, the prompts and the criteria. Every screening
            of titles and abstracts then says whether it screens the same way, before it starts and
            on record.
          </p>
          {elsewhere.length > 0 && (
            <div className="space-y-1">
              <p>
                Was the screening measured in another study? Take its fixed set-up for this one:
                this study&apos;s criteria are then compared with it word for word.
              </p>
              <ul className="space-y-1">
                {elsewhere.map((other) => (
                  <li key={other.fixId} className="flex flex-wrap items-center gap-2">
                    <span>
                      <span className="font-medium">{other.study}</span>, fixed{" "}
                      {fixedOn(other.fixedAt)}
                      <span className="text-muted-foreground">
                        {" "}
                        ({other.models.join(", ")}
                        {other.promptFingerprint && `, prompts ${other.promptFingerprint}`})
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={take.isPending}
                      onClick={() => take.mutate(other.fixId)}
                    >
                      <Lock className="mr-1 h-3 w-3" />
                      Take it for this study
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    );
  }

  const differences = data?.now?.differences ?? [];
  const differs = differences.length > 0;
  const run = data?.fixed?.takenFrom
    ? `the study \u201c${data.fixed.takenFrom}\u201d`
    : data?.fixed?.runStartedAt
      ? `the run of ${dayAndTime.format(new Date(data.fixed.runStartedAt))}`
      : "a run";
  return (
    <div
      data-testid="fixed-setup"
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm",
        differs
          ? "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30"
          : "border-green-200 bg-green-50/50 dark:border-green-900 dark:bg-green-950/20",
      )}
    >
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-2">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0 max-w-3xl space-y-1">
          <p>
            <span className="font-medium">
              The set-up of {run} is fixed{data?.fixed?.takenFrom && " for this study"}
            </span>{" "}
            (since {fixedOn(fixed.fixedAt)}
            {fixed.fixedByName && `, by ${fixed.fixedByName}`}){fixed.note && `: ${fixed.note}`}.
            Every screening of titles and abstracts is compared with it.
          </p>
          {!data ? null : differs ? (
            <>
              <p className="font-medium text-amber-800 dark:text-amber-200">
                <AlertTriangle className="mr-1 inline h-4 w-4 align-text-bottom" />A screening
                started now would differ:
              </p>
              <Differences of={differences} here="now" />
              <p className="text-xs text-muted-foreground">
                Models and their settings come from python-service/.env, the criteria from
                Parameters, the prompts from the code of the tool.
              </p>
            </>
          ) : (
            <p className="text-green-800 dark:text-green-200">
              <Check className="mr-1 inline h-4 w-4 align-text-bottom" />A screening started now
              would screen the same way.
            </p>
          )}
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={lift.isPending}
        onClick={() => setLifting(true)}
        title="Runs are no longer compared with it; it stays on record"
      >
        Lift
      </Button>
      <AlertDialog open={lifting} onOpenChange={setLifting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Lift the fixed set-up?</AlertDialogTitle>
            <AlertDialogDescription>
              Screenings are then no longer compared with it, and none says before it starts that it
              would screen otherwise. That it was fixed, and until when, stays on record. You can
              fix the set-up of a run again at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => lift.mutate()}>Lift it</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Fixes the set-up of a run when asked, after a yes where another set-up is fixed already:
 * what the earlier screenings were measured with would then no longer be what counts.
 * `ask` goes to the list of runs, `dialog` onto the page.
 */
export function useFixSetup(studyId: string, fixed: FixedSummary | null | undefined) {
  const { fix } = useFixing(studyId);
  const [asked, setAsked] = useState<string | null>(null);
  const ask = (runId: string) => (fixed ? setAsked(runId) : fix.mutate(runId));
  const dialog = (
    <AlertDialog open={asked !== null} onOpenChange={(open) => !open && setAsked(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Fix the set-up of this run instead?</AlertDialogTitle>
          <AlertDialogDescription>
            A set-up is fixed for this study{fixed && ` since ${fixedOn(fixed.fixedAt)}`}. With this
            one in its place, screenings from now on are compared with the set-up of this run. The
            earlier fix stays on record, with the day it ended, and so does how the runs so far
            stood to it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep the fixed one</AlertDialogCancel>
          <AlertDialogAction onClick={() => asked && fix.mutate(asked)}>
            Fix this one
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog, fixing: fix.isPending };
}

/**
 * How a run stands to the fixed set-up, in its row of the list, and the button to fix its
 * own where the page can do that (`onFix`).
 */
export function RunSetupMark({
  run,
  onFix,
  fixing = false,
}: {
  run: {
    id: string;
    stage: string;
    status: string;
    config: unknown;
    setup?: RunSetup | null;
  };
  onFix?: (runId: string) => void;
  fixing?: boolean;
}) {
  if (run.stage !== "SCREENING") return null;
  const setup = run.setup ?? null;
  return (
    <div className="mt-1 space-y-1 text-xs" data-testid="run-setup">
      {setup?.state === "fixed" && (
        <Badge variant="secondary" className="bg-green-100 text-green-800">
          <Lock className="mr-1 h-3 w-3" />
          Fixed set-up
        </Badge>
      )}
      {setup?.state === "same" && (
        <div className="flex gap-1 text-green-700">
          <Check className="mt-0.5 h-3 w-3 shrink-0" />
          Same set-up as fixed
        </div>
      )}
      {setup?.state === "differs" && (
        <details className="text-amber-700">
          <summary className="cursor-pointer">
            <AlertTriangle className="mr-1 inline h-3 w-3 align-text-bottom" />
            Differs from the fixed set-up ({setup.differences.length})
          </summary>
          <div className="mt-1 max-w-md">
            <Differences of={setup.differences} />
          </div>
        </details>
      )}
      {setup?.versions.map((v) => (
        <div key={v.what} className="flex gap-1 text-amber-700">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="break-all">
            {v.what}: {v.here}; the fixed run had {v.fixed}
          </span>
        </div>
      ))}
      {onFix && setup?.state !== "fixed" && !!run.config && run.status !== "RUNNING" && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          disabled={fixing}
          onClick={() => onFix(run.id)}
          title="Compare every screening of titles and abstracts with the set-up of this run"
        >
          <Lock className="mr-1 h-3 w-3" />
          Fix this set-up
        </Button>
      )}
    </div>
  );
}

/** Whether a screening may only start once the person has said so: its set-up differs. */
export const needsConsent = (query: { data?: { setup?: SetupCheck | null } | null }) =>
  (query.data?.setup?.differences.length ?? 0) > 0;

/**
 * In the dialog before a screening: that it would screen as fixed, or what it would do
 * otherwise, with a box to tick before it can start.
 */
export function SetupNote({
  setup,
  consent,
}: {
  setup: SetupCheck;
  consent?: { agreed: boolean; onChange: (agreed: boolean) => void };
}) {
  if (setup.differences.length === 0) {
    return (
      <p className="flex items-start gap-2 text-xs text-green-700" data-testid="setup-note">
        <Check className="mt-px h-3.5 w-3.5 shrink-0" />
        The same set-up as fixed for this study on {fixedOn(setup.fixedAt)}.
      </p>
    );
  }
  return (
    <div
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
      data-testid="setup-note"
    >
      <p className="flex items-start gap-2 font-medium">
        <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
        This screening would differ from the set-up fixed for this study on {fixedOn(setup.fixedAt)}
        :
      </p>
      <Differences of={setup.differences} here="now" />
      <p>
        What was measured with the fixed set-up does not hold for a run that screens otherwise. To
        screen as fixed, cancel and change it back: models and their settings in
        python-service/.env, criteria under Parameters.
      </p>
      {consent && (
        <label className="flex items-start gap-2 font-medium">
          <Checkbox
            className="mt-px"
            checked={consent.agreed}
            onCheckedChange={(checked) => consent.onChange(checked === true)}
          />
          Screen with this other set-up all the same
        </label>
      )}
    </div>
  );
}
