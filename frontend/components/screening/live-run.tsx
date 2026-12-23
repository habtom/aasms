"use client";

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ProblemNote } from "@/components/screening/problem-note";
import { getJson, sendJson } from "@/lib/client";
import type { RunKind } from "@/lib/screening-runs";
import type { StoppedRun } from "@/lib/services/screening/run-record";

export interface LiveRun {
  id: string;
  kind: RunKind;
  total: number;
  done: number;
  stopping: boolean;
  startedAt: string;
}

const WHAT: Record<RunKind, string> = {
  screening: "Title and abstract screening",
  full_text: "Full-text screening",
  classification: "Classification",
  snowballing: "Looking up what the papers cite and what cites them",
  pdfs: "Looking for free PDFs",
  texts: "Reading the texts of the papers for the search",
};

export const liveRunsKey = (studyId: string) => ["live-runs", studyId];

/** The runs going on in the server; asked for often while there are some. */
function useLiveRuns(studyId: string) {
  return useQuery({
    queryKey: liveRunsKey(studyId),
    queryFn: () =>
      getJson<{ runs: LiveRun[]; stopped: StoppedRun[] }>(`/api/studies/${studyId}/runs/live`),
    refetchInterval: (query) => (query.state.data?.runs.length ? 1500 : 30_000),
  });
}

/**
 * How far the runs of these kinds are, with a button to stop them, and why the last one
 * ended early if a problem stopped it. They go on in the server when the page is closed.
 * When one ends, everything shown is loaded again.
 */
export function LiveRuns({ studyId, kinds }: { studyId: string; kinds: RunKind[] }) {
  const queryClient = useQueryClient();
  const { data } = useLiveRuns(studyId);
  const runs = (data?.runs ?? []).filter((run) => kinds.includes(run.kind));
  const stopped = (data?.stopped ?? []).filter(
    (run) => kinds.includes(run.kind) && !runs.some((live) => live.kind === run.kind),
  );
  const before = useRef(0);
  useEffect(() => {
    if (before.current > 0 && runs.length < before.current) queryClient.invalidateQueries();
    before.current = runs.length;
  }, [runs.length, queryClient]);

  const stop = async (id: string) => {
    try {
      await sendJson("POST", `/api/studies/${studyId}/runs/${id}/stop`);
      queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The run could not be stopped");
    }
  };

  return (
    <>
      {stopped.map((run) => (
        <ProblemNote key={run.id} className="mb-4">
          <p>
            {WHAT[run.kind]} stopped after {run.judged} of {run.total} papers. The others are as
            they were; start it again once this is solved.
          </p>
          <p>{run.problem}</p>
        </ProblemNote>
      ))}
      {runs.map((run) => (
        <div
          key={run.id}
          data-testid={`live-${run.kind}`}
          className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200"
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>
            {WHAT[run.kind]}: {run.done} of {run.total} papers. It goes on when you close this page.
          </span>
          <div className="h-1.5 min-w-32 flex-1 overflow-hidden rounded-full bg-blue-100">
            <div
              className="h-full rounded-full bg-blue-600 transition-[width]"
              style={{ width: `${(run.done / Math.max(1, run.total)) * 100}%` }}
            />
          </div>
          {run.kind !== "screening" && (
            <Button
              size="sm"
              variant="outline"
              disabled={run.stopping}
              onClick={() => stop(run.id)}
            >
              {run.stopping ? "Stopping after the papers in hand" : "Stop"}
            </Button>
          )}
        </div>
      ))}
    </>
  );
}
