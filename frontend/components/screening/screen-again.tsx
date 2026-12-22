"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import { useImport } from "@/context/import-context";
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
  const [confirming, setConfirming] = useState(false);
  const { data } = useQuery<{ screenedIds: string[]; running: unknown[] }>({
    queryKey: ["screening", studyId],
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/screening`);
      if (!res.ok) throw new Error("Failed to load the screening state");
      return res.json();
    },
    refetchInterval: 30_000,
  });
  const ids = data?.screenedIds ?? [];
  if (ids.length === 0) return null;
  const busy = isImporting || status === "confirming" || (data?.running.length ?? 0) > 0;

  const start = async (estimate: ScreeningEstimate | null) => {
    await resumeScreening(studyId, ids, estimate, "again");
    for (const key of ["screening", "screening-runs", "evaluation", "study"]) {
      queryClient.invalidateQueries({ queryKey: [key, studyId] });
    }
  };

  return (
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
        ? Screen the {ids.length} papers again with it. Every run stays on record and can be
        compared below, and what a person decided on a paper stays as it is.
      </p>
      <Button
        size="sm"
        variant={criteriaChanged ? "default" : "outline"}
        disabled={busy}
        onClick={() => setConfirming(true)}
      >
        <RotateCcw className="mr-1 h-4 w-4" />
        Screen again
      </Button>
      <ConfirmScreeningDialog
        open={confirming}
        onOpenChange={setConfirming}
        studyId={studyId}
        stage="SCREENING"
        sourceIds={ids}
        title={`Screen ${ids.length} papers again`}
        description="Their titles and abstracts, with the models and criteria of now. The papers get the new verdicts; the earlier run stays on record."
        onConfirm={(estimate) => void start(estimate)}
      />
    </div>
  );
}
