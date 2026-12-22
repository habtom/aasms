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
/** Why the papers are screened, as the run records it. */
type ScreeningTrigger = "import" | "resume" | "again";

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
  | "error";

interface ImportContextType {
  isImporting: boolean;
  status: ImportStatus;
  mode: ImportMode;
  progress: ImportProgress;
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
    /** "again" for papers that were screened before, e.g. with other criteria */
    trigger?: "resume" | "again",
  ) => Promise<void>;
  reset: () => void;
  minimize: () => void; // Allow user to "background" it explicitly if we add that UI
}

const ImportContext = createContext<ImportContextType | undefined>(undefined);

export function ImportProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ImportStatus>("idle");
  const [mode, setMode] = useState<ImportMode>("import");
  const [activeStudyId, setActiveStudyId] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress>(EMPTY_PROGRESS);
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

  /** Runs the title and abstract screening of the papers and counts the results as they come. */
  const screenSources = useCallback(
    async (studyId: string, sourceIds: string[], trigger: ScreeningTrigger = "import") => {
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

      const reader = streamRes.body.getReader();

      for await (const line of readNdjsonLines(reader)) {
        let event: { type?: string; result?: ScreeningResult };
        try {
          event = JSON.parse(line);
        } catch (e) {
          console.error("Error parsing stream event", e);
          continue;
        }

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
    },
    [],
  );

  const resumeScreening = useCallback(
    async (
      studyId: string,
      sourceIds: string[],
      estimate?: ScreeningEstimate | null,
      trigger: "resume" | "again" = "resume",
    ) => {
      setMode("resume");
      setActiveStudyId(studyId);
      setBatchId(null);
      setStatus("importing");
      setProgress({ ...EMPTY_PROGRESS, total: sourceIds.length });
      takeEstimate(estimate);

      try {
        await screenSources(studyId, sourceIds, trigger);
        setStatus("complete");
        toast.success("Screening complete", {
          description: `Screened ${sourceIds.length} papers.`,
        });
      } catch (error) {
        console.error("Screening failed:", error);
        setStatus("error");
        toast.error("Screening Failed", {
          description: error instanceof Error ? error.message : "An error occurred.",
        });
      } finally {
        refreshStudy(studyId);
      }
    },
    [screenSources, takeEstimate, refreshStudy],
  );

  const startImport = useCallback(
    async (studyId: string, formData: FormData, options?: StartImportOptions) => {
      setMode("import");
      setActiveStudyId(studyId);
      setStatus("importing");
      setPendingScreening(null);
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
        setStatus("error");
        toast.error("Import Failed", {
          description: error instanceof Error ? error.message : "An error occurred during import.",
        });
      }
    },
    [refreshStudy],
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
        await screenSources(pending.studyId, pending.sourceIds);
        refreshStudy(pending.studyId);
        toast.success("Import Complete", {
          description: `Processed ${pending.sourceIds.length} sources.`,
        });
        await fetchPdfsIfAsked(pending);
        setStatus("complete");
      } catch (error) {
        console.error("Screening failed:", error);
        setStatus("error");
        toast.error("Import Failed", {
          description: error instanceof Error ? error.message : "An error occurred during import.",
        });
      } finally {
        refreshStudy(pending.studyId);
      }
    },
    [pendingScreening, screenSources, fetchPdfsIfAsked, takeEstimate, refreshStudy],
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
