"use client";

import React, { createContext, useContext, useState, ReactNode, useCallback } from "react";
import { toast } from "sonner"; // Using sonner as seen in providers.tsx (layout uses Toaster from sonner)
import { readNdjsonLines, readSseEvents } from "@/lib/sse-stream";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";

interface ImportProgress {
  total: number;
  processed: number;
  included: number;
  excluded: number;
  /** Screened, but a vote failed or tied: left to a person to decide. */
  needsReview: number;
  errors: number;
  // Open-access PDF retrieval, run after screening when enabled
  pdfsTotal: number;
  pdfsProcessed: number;
  pdfsRetrieved: number;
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
};

type ImportStatus =
  | "idle"
  | "uploading"
  | "reviewing"
  | "importing"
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
  /** Screens papers that a stopped screening left behind, with the same progress display. */
  resumeScreening: (studyId: string, sourceIds: string[]) => Promise<void>;
  reset: () => void;
  minimize: () => void; // Allow user to "background" it explicitly if we add that UI
}

const ImportContext = createContext<ImportContextType | undefined>(undefined);

export function ImportProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ImportStatus>("idle");
  const [mode, setMode] = useState<ImportMode>("import");
  const [activeStudyId, setActiveStudyId] = useState<string | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ImportProgress>({
    total: 0,
    processed: 0,
    included: 0,
    excluded: 0,
    needsReview: 0,
    errors: 0,
    pdfsTotal: 0,
    pdfsProcessed: 0,
    pdfsRetrieved: 0,
  });

  const reset = useCallback(() => {
    setStatus("idle");
    setActiveStudyId(null);
    setBatchId(null);
    setProgress({
      total: 0,
      processed: 0,
      included: 0,
      excluded: 0,
      needsReview: 0,
      errors: 0,
      pdfsTotal: 0,
      pdfsProcessed: 0,
      pdfsRetrieved: 0,
    });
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
    async (studyId: string, sourceIds: string[], trigger: "import" | "resume" = "import") => {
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

          setProgress((prev) => ({
            ...prev,
            processed: (prev.processed || 0) + 1,
            included: outcome === "include" ? prev.included + 1 : prev.included,
            excluded: outcome === "exclude" ? prev.excluded + 1 : prev.excluded,
            needsReview: outcome === "review" ? prev.needsReview + 1 : prev.needsReview,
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
    async (studyId: string, sourceIds: string[]) => {
      setMode("resume");
      setActiveStudyId(studyId);
      setBatchId(null);
      setStatus("importing");
      setProgress({ ...EMPTY_PROGRESS, total: sourceIds.length });

      try {
        await screenSources(studyId, sourceIds, "resume");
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
      }
    },
    [screenSources],
  );

  const startImport = useCallback(
    async (studyId: string, formData: FormData, options?: StartImportOptions) => {
      setMode("import");
      setActiveStudyId(studyId);
      setStatus("importing");
      setProgress({
        total: 0,
        processed: 0,
        included: 0,
        excluded: 0,
        needsReview: 0,
        errors: 0,
        pdfsTotal: 0,
        pdfsProcessed: 0,
        pdfsRetrieved: 0,
      });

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

        // Step 2: Stream Analysis
        await screenSources(studyId, newSourceIds);

        toast.success("Import Complete", {
          description: `Processed ${newSourceIds.length} sources.`,
        });

        // Step 3: Open-access PDFs, if requested. A failure here must not
        // invalidate the import that already succeeded.
        if (options?.fetchPdfs) {
          try {
            const retrieved = await fetchPdfsForSources(studyId, newSourceIds);
            toast.success("PDF retrieval complete", {
              description: `Found ${retrieved} of ${newSourceIds.length} PDFs via open access.`,
            });
          } catch (pdfError) {
            console.error("PDF retrieval failed:", pdfError);
            toast.error("PDF Retrieval Failed", {
              description:
                pdfError instanceof Error
                  ? pdfError.message
                  : "Sources were imported without PDFs.",
            });
          }
        }

        setStatus("complete");
      } catch (error) {
        console.error("Global import failed:", error);
        setStatus("error");
        toast.error("Import Failed", {
          description: error instanceof Error ? error.message : "An error occurred during import.",
        });
      }
    },
    [fetchPdfsForSources, screenSources],
  );

  const value = {
    isImporting: status === "importing" || status === "fetching_pdfs",
    status,
    mode,
    progress,
    activeStudyId,
    batchId,
    startImport,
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
