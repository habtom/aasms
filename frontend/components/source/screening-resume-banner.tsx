"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProblemNote } from "@/components/screening/problem-note";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import { useImport } from "@/context/import-context";
import { getJson } from "@/lib/client";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";

interface ScreeningState {
  leftBehindIds: string[];
  /** What ended the last screening early, if a problem did */
  problem: string | null;
  running: { total: number; done: number; lastEventAt: string }[];
}

/**
 * On the Sources page: papers whose title and abstract screening was put off or
 * stopped before it reached them, with a button to screen them now (after a look at
 * the cost), and screenings going on in the background (for example after their
 * browser tab was closed).
 */
export function ScreeningResumeBanner({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const { isImporting, status, activeStudyId, resumeScreening } = useImport();
  const [confirming, setConfirming] = useState(false);
  // This tab is screening this study, or waits to be told whether to
  const busyHere = (isImporting || status === "confirming") && activeStudyId === studyId;

  const { data } = useQuery({
    queryKey: ["screening", studyId],
    queryFn: () => getJson<ScreeningState>(`/api/studies/${studyId}/screening`),
    refetchInterval: 30_000,
  });

  // While this tab screens, the progress card in the corner shows it
  if (!data || busyHere) return null;

  const left = data.leftBehindIds.length;
  const total = data.running.reduce((sum, run) => sum + run.total, 0);
  const done = data.running.reduce((sum, run) => sum + run.done, 0);

  const screenNow = async (estimate: ScreeningEstimate | null) => {
    await resumeScreening(studyId, data.leftBehindIds, estimate);
    queryClient.invalidateQueries({ queryKey: ["screening", studyId] });
    queryClient.invalidateQueries({ queryKey: ["study", studyId] });
  };

  return (
    <>
      {data.running.length > 0 && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
          <Loader2 className="h-4 w-4 animate-spin" />A screening is running in the background:{" "}
          {done} of {total} papers done. Reload the page to see the results so far.
        </div>
      )}
      {left > 0 && (
        <ProblemNote
          className="mb-4"
          action={
            <Button size="sm" onClick={() => setConfirming(true)} disabled={isImporting}>
              Screen {left === 1 ? "it" : "them"} now
            </Button>
          }
        >
          {data.problem ? (
            <>
              <p>
                {left} {left === 1 ? "paper is" : "papers are"} not screened yet, because the last
                screening stopped.
              </p>
              <p>{data.problem}</p>
            </>
          ) : (
            <p>
              {left} {left === 1 ? "paper is" : "papers are"} not screened yet: the screening was
              put off after the import, or it stopped before it reached them, for example because
              the computer slept or a service was restarted.
            </p>
          )}
        </ProblemNote>
      )}
      <ConfirmScreeningDialog
        open={confirming}
        onOpenChange={setConfirming}
        studyId={studyId}
        stage="SCREENING"
        sourceIds={data.leftBehindIds}
        title={`Screen ${left} ${left === 1 ? "paper" : "papers"}`}
        description="Their titles and abstracts, with the models and criteria of now."
        onConfirm={(estimate) => void screenNow(estimate)}
      />
    </>
  );
}
