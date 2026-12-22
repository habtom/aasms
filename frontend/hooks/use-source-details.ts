import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Source } from "../types/source";
import { sendJson } from "@/lib/client";

async function fetchSource(studyId: string, sourceId: string): Promise<Source> {
  const response = await fetch(`/api/studies/${studyId}/sources/${sourceId}`);
  if (!response.ok) throw new Error("Failed to fetch source");
  const data = await response.json();
  return data.data;
}

async function fetchAnalysis(studyId: string, sourceId: string) {
  const response = await fetch(`/api/studies/${studyId}/sources/${sourceId}/analysis`);
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail?.error || detail?.detail || "Failed to fetch analysis");
  }
  const data = await response.json();
  return data;
}

async function reparseSource(studyId: string, sourceId: string) {
  const res = await fetch(`/api/studies/${studyId}/sources/${sourceId}/reparse`, {
    method: "POST",
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.error || "Failed to re-parse PDF");
  }
  const data = await res.json();
  return data.data;
}

export function useSourceDetails(studyId: string, sourceId: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [reparseLoading, setReparseLoading] = useState(false);
  const [reparseError, setReparseError] = useState<string | null>(null);
  const [autoAnalyzeError, setAutoAnalyzeError] = useState<string | null>(null);
  const [loadingInclusionAnalysis, setLoadingInclusionAnalysis] = useState(false);

  const {
    data: source,
    isLoading: sourceLoading,
    error: sourceError,
  } = useQuery({
    queryKey: ["source", studyId, sourceId],
    queryFn: () => fetchSource(studyId, sourceId),
    refetchInterval: (query) => {
      const data = query.state.data as Source | undefined;
      if (!data) return false;
      // Removed strict PDF check to allow polling for WEBPAGE/BLOG_POST
      const needsParsed = !data.metadataParsed;
      const watchStatuses = ["EXTRACTING_METADATA", "PENDING_METADATA"];
      return needsParsed && watchStatuses.includes(data.status) ? 2000 : false;
    },
    refetchIntervalInBackground: true,
  });

  const {
    data: analysisData,
    isLoading: analysisLoading,
    error: analysisError,
    isError: analysisIsError,
  } = useQuery({
    queryKey: ["analysis", studyId, sourceId],
    queryFn: () => fetchAnalysis(studyId, sourceId),
    enabled: !!source,
    retry: 1,
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/studies/${studyId}/sources/${sourceId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete source");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      router.push(`/studies/${studyId}/sources`);
    },
  });

  const reparseMutation = useMutation({
    mutationFn: async () => {
      setReparseLoading(true);
      setReparseError(null);
      try {
        return await reparseSource(studyId, sourceId);
      } catch (e: any) {
        setReparseError(e?.message || "Failed to re-parse");
        throw e;
      } finally {
        setReparseLoading(false);
      }
    },
  });

  const patchMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await fetch(`/api/studies/${studyId}/sources/${sourceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}));
        throw new Error(detail.error || "Failed to update source");
      }
      return res.json();
    },
    onSuccess: (_data, payload) => {
      const reload = () =>
        Promise.all(
          [
            ["source", studyId, sourceId],
            ["analysis", studyId, sourceId],
            ["study", studyId],
            ["progress", studyId],
          ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
        );
      void reload();
      // A paper that waited for its metadata is screened now; a corrected one is not
      if (payload?.status !== "READY_FOR_ANALYSIS") return;
      void (async () => {
        setAutoAnalyzeError(null);
        setLoadingInclusionAnalysis(true);
        try {
          await sendJson("POST", `/api/studies/${studyId}/sources/${sourceId}/analyze`);
        } catch (e) {
          setAutoAnalyzeError(e instanceof Error ? e.message : "The paper could not be screened");
        } finally {
          setLoadingInclusionAnalysis(false);
          await reload();
        }
      })();
    },
  });

  return {
    source,
    sourceLoading,
    sourceError,
    analysisData,
    analysisLoading,
    analysisError,
    analysisIsError,
    deleteMutation,
    reparseMutation,
    patchMutation,
    reparseLoading,
    reparseError,
    autoAnalyzeError,
    loadingInclusionAnalysis,
  };
}
