"use client";

import React, {
  createContext,
  useContext,
  useState,
  ReactNode,
  useCallback,
  useRef,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner"; // Using sonner as seen in providers.tsx (layout uses Toaster from sonner)
import { readNdjsonLines, readSseEvents } from "@/lib/sse-stream";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";
import { usageCost, type ModelPrice } from "@/lib/services/screening/usage";

interface ImportProgress {
  total: number;
  processed: number;
  included: number;
  excluded: number;
  /** Screened, but a criterion stayed open: left to a person to decide. */
  needsReview: number;
  errors: number;
  // Open-access PDF retrieval, run after screening when enabled
  pdfsTotal: number;
  pdfsProcessed: number;
  pdfsRetrieved: number;
  /** What the screening has cost so far, at the prices of its estimate (US dollars) */
  costUsd: number;
  /** What the estimate expected it to cost; null without an estimate */
  expectedCostUsd: number | null;
  /** Papers imported but not screened, because their screening was put off */
  postponed: number;
}

/** Papers an import created, waiting for the screening to be confirmed or put off */
interface PendingScreening {
  studyId: string;
  sourceIds: string[];
  fetchPdfs: boolean;
}

interface StartImportOptions {
  /** Look up an open-access PDF for every newly imported source. */
  fetchPdfs?: boolean;
}

interface PdfBatchEvent {
  type: "progress" | "complete";
  status?: "success" | "error" | "skipped";
  summary?: { total: number; success: number; errors: number; skipped: number };
}

/** "import" for a file being imported, "resume" for screening papers a stopped run left behind. */
type ImportMode = "import" | "resume";
type OfferingPage = "Sources" | "Screening";
/** Why the papers are screened, as the run records it. */
type ScreeningTrigger = "import" | "resume" | "again";

interface ResumeOptions {
  /** "again" for papers that were screened before, e.g. with other criteria */
  trigger?: "resume" | "again";
  /** Where the papers are offered that it leaves when it stops */
  offeredOn?: OfferingPage;
}

const EMPTY_PROGRESS: ImportProgress = {
  total: 0,
  processed: 0,
  included: 0,
  excluded: 0,
  needsReview: 0,
  errors: 0,
  pdfsTotal: 0,
  pdfsProcessed: 0,
  pdfsRetrieved: 0,
  costUsd: 0,
  expectedCostUsd: null,
  postponed: 0,
};

type ImportStatus =
  | "idle"
  | "uploading"
  | "reviewing"
  | "importing"
  // The import created the papers; their screening waits to be confirmed or put off
  | "confirming"
  | "fetching_pdfs"
  | "complete"
  // The screening ended early; the papers it did not reach wait on the Sources page
  | "stopped"
  | "error";

interface ImportContextType {
  isImporting: boolean;
  status: ImportStatus;
  mode: ImportMode;
  progress: ImportProgress;
  /** Why the import failed or the screening stopped; null while all is well */
  problem: string | null;
  activeStudyId: string | null;
  batchId: string | null;
  startImport: (studyId: string, formData: FormData, options?: StartImportOptions) => Promise<void>;
  /** The papers of the import whose screening waits for confirmation, while status is "confirming". */
  pendingScreening: PendingScreening | null;
  /** Starts the screening of the imported papers; the estimate prices the cost so far. */
  confirmScreening: (estimate: ScreeningEstimate | null) => Promise<void>;
  /** Leaves the imported papers unscreened; the Sources page offers to screen them. */
  postponeScreening: () => Promise<void>;
  /** Screens papers that a stopped screening left behind, with the same progress display. */
  resumeScreening: (
    studyId: string,
    sourceIds: string[],
    estimate?: ScreeningEstimate | null,
    options?: ResumeOptions,
  ) => Promise<void>;
  /** The page that offers the papers a stopped screening has left */
  offeredOn: OfferingPage;
  reset: () => void;
  minimize: () => void; // Allow user to "background" it explicitly if we add that UI
}

const ImportContext = createContext<ImportContextType | undefined>(undefined);

/** The lines as they come. The server screens on when the connection to it breaks. */
async function* connected(lines: AsyncIterable<string>) {
  try {
    yield* lines;
  } catch (error) {
    console.error("The connection broke during the screening", error);
    throw new Error(
      "The connection to the app was lost. The screening may go on in the background: the " +
        "Sources page shows how far it is, or offers to screen the papers that are left.",
    );
  }
}

export function ImportProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ImportStatus>("idle");
  const [mode, setMode] = useState<ImportMode>("import");
  const [activeStudyId, setActiveStudyId] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress>(EMPTY_PROGRESS);
  const [problem, setProblem] = useState<string | null>(null);
  const [offeredOn, setOfferedOn] = useState<OfferingPage>("Sources");
  const [pendingScreening, setPendingScreening] = useState<PendingScreening | null>(null);
  // The prices of the running screening's models, for its cost so far
  const prices = useRef<{ model: string; price: ModelPrice | null }[]>([]);

  const queryClient = useQueryClient();
  /** Everything any page has loaded about the study is out of date after an import or a run. */
  const refreshStudy = useCallback(
    (studyId: string) => {
      queryClient.invalidateQueries({ predicate: (q) => q.queryKey.includes(studyId) });
      queryClient.invalidateQueries({ queryKey: ["studies"] });
    },
    [queryClient],
  );

  const reset = useCallback(() => {
    setStatus("idle");
    setActiveStudyId(null);
    setBatchId(null);
    setPendingScreening(null);
    setProgress(EMPTY_PROGRESS);
    setProblem(null);
  }, []);

  /** Ends with what went wrong, which the page or the card says until it is dismissed. */
  const endWith = useCallback((how: "stopped" | "error", title: string, error: unknown) => {
    setProblem(error instanceof Error ? error.message : String(error));
    setStatus(how);
    toast.error(title);
  }, []);

  /** Takes the prices and the expected cost of a screening that is about to start. */
  const takeEstimate = useCallback((estimate: ScreeningEstimate | null | undefined) => {
    prices.current = (estimate?.models ?? []).map((m) => ({ model: m.model, price: m.price }));
    setProgress((prev) => ({
      ...prev,
      costUsd: 0,
      expectedCostUsd: estimate?.cost_usd?.mid ?? null,
    }));
  }, []);

  const minimize = useCallback(() => {
    // This could be used to toggle a UI state if we had a maximized/minimized view,
    // but for now the global indicator handles the 'background' view.
  }, []);

  /** Stream the open-access PDF lookup for the sources of a finished import. */
  const fetchPdfsForSources = useCallback(async (studyId: string, sourceIds: string[]) => {
    setStatus("fetching_pdfs");
    setProgress((prev) => ({
      ...prev,
      pdfsTotal: sourceIds.length,
      pdfsProcessed: 0,
      pdfsRetrieved: 0,
    }));

    const response = await fetch(`/api/studies/${studyId}/sources/batch-fetch-pdfs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceIds }),
    });

    if (!response.ok) throw new Error("PDF retrieval failed to start");

    let retrieved = 0;
    await readSseEvents<PdfBatchEvent>(response, (event) => {
      if (event.type === "progress" && event.status) {
        if (event.status === "success") retrieved += 1;
        setProgress((prev) => ({
          ...prev,
          pdfsProcessed: prev.pdfsProcessed + 1,
          pdfsRetrieved: event.status === "success" ? prev.pdfsRetrieved + 1 : prev.pdfsRetrieved,
        }));
      } else if (event.type === "complete" && event.summary) {
        setProgress((prev) => ({
          ...prev,
          pdfsTotal: event.summary!.total,
          pdfsProcessed: event.summary!.total,
          pdfsRetrieved: event.summary!.success,
        }));
        retrieved = event.summary.success;
      }
    });

    return retrieved;
  }, []);

  /**
   * Runs the title and abstract screening of the papers and counts the results as they
   * come. Resolves to why it ended early, or null when it reached every paper.
   */
  const screenSources = useCallback(
    async (
      studyId: string,
      sourceIds: string[],
      trigger: ScreeningTrigger = "import",
    ): Promise<string | null> => {
      const streamRes = await fetch(`/api/studies/${studyId}/import/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceIds, trigger }),
      });

      if (!streamRes.ok) {
        const body = await streamRes.json().catch(() => ({}));
        throw new Error(body.error || "Streaming analysis failed");
      }
      if (!streamRes.body) throw new Error("No response body");

      let stopped: string | null = null;
      for await (const line of connected(readNdjsonLines(streamRes.body.getReader()))) {
        let event: { type?: string; result?: ScreeningResult; reason?: string | null };
        try {
          event = JSON.parse(line);
        } catch (e) {
          console.error("Error parsing stream event", e);
          continue;
        }

        if (event.type === "stopped") stopped = event.reason || "The screening stopped early.";

        if (event.type === "progress" && event.result) {
          const outcome = screeningOutcome(event.result);
          const cost = usageCost(event.result.usage, prices.current).usd;

          setProgress((prev) => ({
            ...prev,
            processed: (prev.processed || 0) + 1,
            included: outcome === "include" ? prev.included + 1 : prev.included,
            excluded: outcome === "exclude" ? prev.excluded + 1 : prev.excluded,
            needsReview: outcome === "review" ? prev.needsReview + 1 : prev.needsReview,
            costUsd: prev.costUsd + cost,
          }));
        } else if (event.type === "error") {
          setProgress((prev) => ({
            ...prev,
            processed: (prev.processed || 0) + 1,
            errors: prev.errors + 1,
          }));
        }
      }
      return stopped;
    },
    [],
  );

  const resumeScreening = useCallback(
    async (
      studyId: string,
      sourceIds: string[],
      estimate?: ScreeningEstimate | null,
      { trigger = "resume", offeredOn = "Sources" }: ResumeOptions = {},
    ) => {
      setMode("resume");
      setOfferedOn(offeredOn);
      setActiveStudyId(studyId);
      setBatchId(null);
      setStatus("importing");
      setProblem(null);
      setProgress({ ...EMPTY_PROGRESS, total: sourceIds.length });
      takeEstimate(estimate);

      try {
        const stopped = await screenSources(studyId, sourceIds, trigger);
        if (stopped) return endWith("stopped", "Screening stopped", stopped);
        setStatus("complete");
        toast.success("Screening complete", {
          description: `Screened ${sourceIds.length} papers.`,
        });
      } catch (error) {
        console.error("Screening failed:", error);
        endWith("error", "Screening failed", error);
      } finally {
        refreshStudy(studyId);
      }
    },
    [screenSources, takeEstimate, refreshStudy, endWith],
  );

  const startImport = useCallback(
    async (studyId: string, formData: FormData, options?: StartImportOptions) => {
      setMode("import");
      setOfferedOn("Sources");
      setActiveStudyId(studyId);
      setStatus("importing");
      setPendingScreening(null);
      setProblem(null);
      setProgress(EMPTY_PROGRESS);

      try {
        // Step 1: Parse and Initialize Batch
        // We assume the formData already contains 'file' and 'databaseSource'
        const response = await fetch(`/api/studies/${studyId}/import`, {
          method: "POST",
          body: formData,
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error || "Import failed");
        }

        const data = await response.json();
        const newSourceIds = data.newSourceIds || [];
        const currentBatchId = data.batchId;
        setBatchId(currentBatchId);
        refreshStudy(studyId);

        setProgress((prev) => ({
          ...prev,
          total: newSourceIds.length,
        }));

        // If no new sources, we are done
        if (newSourceIds.length === 0) {
          setStatus("complete");
          toast.success("Import processed", { description: "No new sources were found." });
          return;
        }

        // Step 2: the screening waits until someone has seen what it should cost and
        // confirmed it (confirmScreening) or put it off (postponeScreening)
        setPendingScreening({
          studyId,
          sourceIds: newSourceIds,
          fetchPdfs: Boolean(options?.fetchPdfs),
        });
        setStatus("confirming");
      } catch (error) {
        console.error("Global import failed:", error);
        endWith("error", "Import failed", error);
      }
    },
    [refreshStudy, endWith],
  );

  /** Open-access PDFs, if the import asked for them. A failure leaves the import as it is. */
  const fetchPdfsIfAsked = useCallback(
    async (pending: PendingScreening) => {
      if (!pending.fetchPdfs) return;
      try {
        const retrieved = await fetchPdfsForSources(pending.studyId, pending.sourceIds);
        toast.success("PDF retrieval complete", {
          description: `Found ${retrieved} of ${pending.sourceIds.length} PDFs via open access.`,
        });
      } catch (pdfError) {
        console.error("PDF retrieval failed:", pdfError);
        toast.error("PDF Retrieval Failed", {
          description:
            pdfError instanceof Error ? pdfError.message : "Sources were imported without PDFs.",
        });
      }
    },
    [fetchPdfsForSources],
  );

  const confirmScreening = useCallback(
    async (estimate: ScreeningEstimate | null) => {
      const pending = pendingScreening;
      if (!pending) return;
      setPendingScreening(null);
      setStatus("importing");
      takeEstimate(estimate);
      try {
        const stopped = await screenSources(pending.studyId, pending.sourceIds);
        refreshStudy(pending.studyId);
        if (!stopped) {
          toast.success("Import Complete", {
            description: `Processed ${pending.sourceIds.length} sources.`,
          });
        }
        await fetchPdfsIfAsked(pending);
        if (stopped) endWith("stopped", "Screening stopped", stopped);
        else setStatus("complete");
      } catch (error) {
        console.error("Screening failed:", error);
        endWith("error", "Screening failed", error);
      } finally {
        refreshStudy(pending.studyId);
      }
    },
    [pendingScreening, screenSources, fetchPdfsIfAsked, takeEstimate, refreshStudy, endWith],
  );

  const postponeScreening = useCallback(async () => {
    const pending = pendingScreening;
    if (!pending) return;
    setPendingScreening(null);
    setProgress((prev) => ({ ...prev, postponed: pending.sourceIds.length }));
    toast.success("Imported without screening", {
      description: `${pending.sourceIds.length} papers wait on the Sources page, which offers to screen them.`,
    });
    await fetchPdfsIfAsked(pending);
    refreshStudy(pending.studyId);
    setStatus("complete");
  }, [pendingScreening, fetchPdfsIfAsked, refreshStudy]);

  const value = {
    isImporting: status === "importing" || status === "fetching_pdfs",
    status,
    mode,
    progress,
    problem,
    offeredOn,
    activeStudyId,
    batchId,
    startImport,
    pendingScreening,
    confirmScreening,
    postponeScreening,
    resumeScreening,
    reset,
    minimize,
  };

  return <ImportContext.Provider value={value}>{children}</ImportContext.Provider>;
}

export function useImport() {
  const context = useContext(ImportContext);
  if (context === undefined) {
    throw new Error("useImport must be used within an ImportProvider");
  }
  return context;
}
