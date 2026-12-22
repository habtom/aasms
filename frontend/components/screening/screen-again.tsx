"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProblemNote } from "@/components/screening/problem-note";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import { useImport } from "@/context/import-context";
import { getJson } from "@/lib/client";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";

/**
 * Screens the study's papers once more, with the criteria and models of now: for a pilot
 * that tries another wording. Every run stays on record, so the wordings can be compared.
 */
export function ScreenAgain({
  studyId,
  criteriaChanged,
}: {
  studyId: string;
  criteriaChanged: boolean;
}) {
  const queryClient = useQueryClient();
  const { isImporting, status, resumeScreening } = useImport();
  const [confirming, setConfirming] = useState<"all" | "rest" | null>(null);
  const { data } = useQuery({
    queryKey: ["screening", studyId],
    queryFn: () =>
      getJson<{
        screenedIds: string[];
        running: unknown[];
        /** What the last one did not reach, when it stopped */
        rest: { ids: string[]; total: number; problem: string | null } | null;
      }>(`/api/studies/${studyId}/screening`),
    refetchInterval: 30_000,
  });
  if (!data || data.screenedIds.length === 0) return null;
  const busy = isImporting || status === "confirming" || data.running.length > 0;
  // With other criteria since, the rest would not be the same screening any more
  const rest = busy || criteriaChanged ? null : data.rest;
  const ids = confirming === "rest" && rest ? rest.ids : data.screenedIds;

  const start = async (estimate: ScreeningEstimate | null) => {
    await resumeScreening(studyId, ids, estimate, {
      trigger: confirming === "rest" ? "resume" : "again",
      offeredOn: "Screening",
    });
    for (const key of ["screening", "screening-runs", "evaluation", "study"]) {
      queryClient.invalidateQueries({ queryKey: [key, studyId] });
    }
  };

  return (
    <>
      {rest && (
        <ProblemNote
          action={
            <Button size="sm" onClick={() => setConfirming("rest")}>
              Screen the other {rest.ids.length}
            </Button>
          }
        >
          <p>
            The last screening stopped before it reached every paper: {rest.ids.length} of{" "}
            {rest.total} still have the verdict of an earlier one.
          </p>
          {rest.problem && <p>{rest.problem}</p>}
        </ProblemNote>
      )}
      <div
        className={
          criteriaChanged
            ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-900 dark:bg-amber-950/30"
            : "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
        }
      >
        <p className="max-w-3xl text-sm">
          {criteriaChanged && (
            <span className="mr-1 font-medium text-amber-800 dark:text-amber-200">
              <AlertTriangle className="mr-1 inline h-4 w-4 align-text-bottom" />
              The criteria have changed since the papers were last screened: their verdicts rest on
              the earlier wording.
            </span>
          )}
          Tried another wording under{" "}
          <Link
            href={`/studies/${studyId}/parameters?tab=criteria`}
            className="underline underline-offset-2"
          >
            Parameters
          </Link>
          ? Screen the {data.screenedIds.length} papers again with it. Every run stays on record and
          can be compared below, and what a person decided on a paper stays as it is.
        </p>
        <Button
          size="sm"
          variant={criteriaChanged ? "default" : "outline"}
          disabled={busy}
          onClick={() => setConfirming("all")}
        >
          <RotateCcw className="mr-1 h-4 w-4" />
          Screen again
        </Button>
        <ConfirmScreeningDialog
          open={confirming !== null}
          onOpenChange={(open) => !open && setConfirming(null)}
          studyId={studyId}
          stage="SCREENING"
          sourceIds={ids}
          title={`Screen ${ids.length} papers again`}
          description="Their titles and abstracts, with the models and criteria of now. The papers get the new verdicts; the earlier run stays on record."
          onConfirm={(estimate) => void start(estimate)}
        />
      </div>
    </>
  );
}
