import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Source } from "../types/source";
import { getData, getJson, saidBy, sendJson } from "@/lib/client";

export function useSourceDetails(studyId: string, sourceId: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const api = `/api/studies/${studyId}/sources/${sourceId}`;
  const [reparseLoading, setReparseLoading] = useState(false);
  const [reparseError, setReparseError] = useState<string | null>(null);
  const [autoAnalyzeError, setAutoAnalyzeError] = useState<string | null>(null);
  const [loadingInclusionAnalysis, setLoadingInclusionAnalysis] = useState(false);

  const {
    data: source,
    isLoading: sourceLoading,
    error: sourceError,
    refetch: refetchSource,
  } = useQuery({
    queryKey: ["source", studyId, sourceId],
    queryFn: () => getData<Source>(api),
    meta: { shown: true },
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    queryFn: () => getJson<any>(`${api}/analysis`),
    enabled: !!source,
    meta: { shown: true },
  });

  const deleteMutation = useMutation({
    mutationFn: () => sendJson("DELETE", api),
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
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (await sendJson<{ data: any }>("POST", `${api}/reparse`)).data;
      } catch (e) {
        setReparseError(saidBy(e));
        throw e;
      } finally {
        setReparseLoading(false);
      }
    },
  });

  const patchMutation = useMutation({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mutationFn: (payload: any) => sendJson("PATCH", api, payload),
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
          await sendJson("POST", `${api}/analyze`);
        } catch (e) {
          setAutoAnalyzeError(saidBy(e));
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
    refetchSource,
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
