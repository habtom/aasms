"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useImport } from "@/context/import-context";

interface ScreeningState {
  leftBehindIds: string[];
  running: { total: number; done: number; lastEventAt: string }[];
}

/**
 * On the Sources page: papers that a stopped title and abstract screening left
 * behind, with a button to screen them now, and screenings going on in the
 * background (for example after their browser tab was closed).
 */
export function ScreeningResumeBanner({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const { isImporting, activeStudyId, resumeScreening } = useImport();
  const busyHere = isImporting && activeStudyId === studyId;

  const { data } = useQuery<ScreeningState>({
    queryKey: ["screening", studyId],
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/screening`);
      if (!res.ok) throw new Error("Failed to load the screening state");
      return res.json();
    },
    refetchInterval: 30_000,
  });

  // While this tab screens, the progress card in the corner shows it
  if (!data || busyHere) return null;

  const left = data.leftBehindIds.length;
  const total = data.running.reduce((sum, run) => sum + run.total, 0);
  const done = data.running.reduce((sum, run) => sum + run.done, 0);

  const screenNow = async () => {
    await resumeScreening(studyId, data.leftBehindIds);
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
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 dark:border-orange-900 dark:bg-orange-950/30">
          <p className="flex items-start gap-2 text-sm text-orange-800 dark:text-orange-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {left} {left === 1 ? "paper was" : "papers were"} never screened: the screening stopped
            or failed before it finished them, for example because the computer slept or a service
            was restarted.
          </p>
          <Button size="sm" onClick={screenNow} disabled={isImporting}>
            Screen {left === 1 ? "it" : "them"} now
          </Button>
        </div>
      )}
    </>
  );
}
