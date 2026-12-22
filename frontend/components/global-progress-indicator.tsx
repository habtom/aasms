"use client";

import { useImport } from "@/context/import-context";
import { screeningIssuesNote, unjudged } from "@/lib/import-progress";
import { OutcomeTiles } from "@/components/screening/outcome-tiles";
import { ScreeningConfirmCard } from "@/components/screening/screening-confirm-card";
import { formatUsd } from "@/lib/services/screening/usage";
import { Progress } from "@/components/ui/progress";
import { Card } from "@/components/ui/card";
import {
  AlertTriangle,
  Loader2,
  CheckCircle2,
  CircleHelp,
  XCircle,
  Minimize2,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter, usePathname, useParams } from "next/navigation";

import { cn } from "@/lib/utils";
import { useLayoutEffect, useRef, useState } from "react";

export function GlobalProgressIndicator() {
  const {
    isImporting,
    status,
    mode,
    progress,
    problem,
    offeredOn,
    activeStudyId,
    batchId,
    reset,
  } = useImport();
  const router = useRouter();
  const pathname = usePathname();
  const [isMinimized, setIsMinimized] = useState(false);

  const ended = status === "complete" || status === "stopped" || status === "error";

  // The import page shows all of this itself, and the page that offers the papers a stopped
  // screening has left says why it stopped, with a button the card would cover. What a page
  // has said, the card does not say again on the next one
  const offeringPage = `/studies/${activeStudyId}/${offeredOn.toLowerCase()}`;
  const pageSaysIt =
    pathname?.endsWith("/sources/add") || (status === "stopped" && pathname === offeringPage);
  const seenEnd = useRef(false);
  useLayoutEffect(() => {
    if (pageSaysIt) seenEnd.current = ended;
    else {
      if (seenEnd.current && ended) reset();
      seenEnd.current = false;
    }
  }, [pageSaysIt, ended, reset]);

  // Only show if we are working on something or just finished
  // If status is idle, don't show
  if (status === "idle" || pageSaysIt) return null;

  const handleViewResults = () => {
    if (problem) {
      router.push(offeringPage);
    } else if (activeStudyId && batchId) {
      router.push(`/studies/${activeStudyId}/sources?filter=new_import&batchId=${batchId}`);
    } else if (activeStudyId) {
      // Screening papers a stopped run left behind: they belong to no single import
      router.push(`/studies/${activeStudyId}/sources`);
    }
    // Ended and looked at: the card would only cover the page
    if (ended) reset();
    else setIsMinimized(true);
  };

  const isFetchingPdfs = status === "fetching_pdfs";
  const isResume = mode === "resume";
  const isConfirming = status === "confirming";

  const percent = isFetchingPdfs
    ? progress.pdfsTotal > 0
      ? (progress.pdfsProcessed / progress.pdfsTotal) * 100
      : 0
    : progress.total > 0
      ? (progress.processed / progress.total) * 100
      : 0;

  // Calculate remaining
  const remaining = isFetchingPdfs
    ? progress.pdfsTotal - progress.pdfsProcessed
    : ended
      ? unjudged(progress)
      : progress.total - progress.processed;
  // One that ended early has its own words on the papers that are left
  const issuesNote = problem ? null : screeningIssuesNote(progress);

  return (
    <div
      className={cn(
        "fixed bottom-4 right-4 z-50 transition-all duration-300 ease-in-out",
        isMinimized ? "w-auto" : "w-[350px]",
      )}
    >
      <Card className="shadow-lg border-primary/20 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        {isMinimized ? (
          <div
            className="p-2 flex items-center gap-3 cursor-pointer"
            onClick={() => setIsMinimized(false)}
          >
            {status === "complete" ? (
              <CheckCircle2 className="h-5 w-5 text-green-500" />
            ) : ended ? (
              <AlertTriangle className="h-5 w-5 text-orange-500" />
            ) : isConfirming ? (
              <CircleHelp className="h-5 w-5 text-primary" />
            ) : (
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            )}
            <div className="flex flex-col">
              <span className="text-xs font-semibold">
                {isFetchingPdfs ? "Fetching PDFs" : isResume ? "Screening" : "Bulk Import"}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {ended
                  ? { complete: "Done", stopped: "Stopped", error: "Failed" }[status]
                  : isConfirming
                    ? "Screen now?"
                    : `${Math.round(percent)}%`}
              </span>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                {(status === "importing" || isFetchingPdfs) && (
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                )}
                {status === "complete" && <CheckCircle2 className="h-4 w-4 text-green-500" />}
                {status === "stopped" && <AlertTriangle className="h-4 w-4 text-orange-500" />}
                {status === "error" && <XCircle className="h-4 w-4 text-destructive" />}

                {status === "importing" &&
                  (isResume ? "Screening Sources..." : "Importing Sources...")}
                {isConfirming && "Papers imported"}
                {isFetchingPdfs && "Fetching PDFs..."}
                {status === "complete" && (isResume ? "Screening Complete" : "Import Complete")}
                {status === "stopped" && "Screening Stopped"}
                {status === "error" &&
                  (isResume || progress.total > 0 ? "Screening Failed" : "Import Failed")}
              </h4>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={() => setIsMinimized(true)}
                >
                  <Minimize2 className="h-3 w-3" />
                </Button>
              </div>
            </div>

            {problem && (
              <p className="max-h-48 overflow-y-auto break-words text-sm text-orange-800 dark:text-orange-200">
                {problem}
              </p>
            )}
            {isConfirming ? (
              <ScreeningConfirmCard />
            ) : status === "error" && progress.total === 0 ? null : (
              <>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Progress</span>
                    <span>
                      {isFetchingPdfs
                        ? `${progress.pdfsProcessed} / ${progress.pdfsTotal}`
                        : `${progress.processed} / ${progress.total}`}
                    </span>
                  </div>
                  <Progress value={percent} className="h-2" />
                </div>

                <div className="py-2">
                  {isFetchingPdfs ? (
                    <p className="text-sm">
                      <span className="font-bold text-green-600">{progress.pdfsRetrieved}</span>{" "}
                      PDFs found, {remaining} to look for
                    </p>
                  ) : (
                    <OutcomeTiles
                      size="sm"
                      kept={progress.included}
                      toReview={progress.needsReview}
                      excluded={progress.excluded}
                      remaining={status === "complete" ? undefined : remaining}
                    />
                  )}
                </div>

                {issuesNote && <p className="text-xs text-orange-700 pb-2">{issuesNote}</p>}
                {!isFetchingPdfs && (progress.costUsd > 0 || progress.expectedCostUsd !== null) && (
                  <p className="text-xs text-muted-foreground">
                    Cost so far {formatUsd(progress.costUsd)}
                    {progress.expectedCostUsd !== null &&
                      `, expected about ${formatUsd(progress.expectedCostUsd)}`}
                  </p>
                )}
                {problem && remaining > 0 && (
                  <p className="text-xs text-muted-foreground">
                    The {offeredOn} page offers to screen the {remaining} that are left once this
                    is solved.
                  </p>
                )}
                {progress.postponed > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {progress.postponed} papers wait to be screened. The Sources page offers to
                    screen them.
                  </p>
                )}
              </>
            )}

            <div className="flex gap-2 justify-end">
              {ended && (
                <Button variant="outline" size="sm" onClick={reset}>
                  Dismiss
                </Button>
              )}
              {!isConfirming && progress.total > 0 && activeStudyId && (
                <Button size="sm" onClick={handleViewResults}>
                  {problem ? `Go to ${offeredOn}` : "View Results"}
                  <ExternalLink className="ml-1 h-3 w-3" />
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
