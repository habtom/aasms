"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ResearchQuestion } from "@/components/parameters/research-questions-editor";
import { Criterion } from "@/components/parameters/criteria-editor";
import { TabKey } from "@/components/parameters/tabs/tab-config";

interface UseParametersMutationsProps {
  studyId: string;
  title: string;
  description: string;
  status: string;
  motivation: string;
  researchQuestions: ResearchQuestion[];
  inclusionCriteria: Criterion[];
  exclusionCriteria: Criterion[];
  onOverviewSaved: (data: { title: string; description: string; status: string; motivation: string }) => void;
  onResearchQuestionsSaved: (rqs: ResearchQuestion[]) => void;
  onCriteriaSaved: (inclusion: Criterion[], exclusion: Criterion[]) => void;
  onSaveSuccess: (tab: TabKey) => void;
}

export function useParametersMutations({
  studyId,
  title,
  description,
  status,
  motivation,
  researchQuestions,
  inclusionCriteria,
  exclusionCriteria,
  onOverviewSaved,
  onResearchQuestionsSaved,
  onCriteriaSaved,
  onSaveSuccess,
}: UseParametersMutationsProps) {
  const queryClient = useQueryClient();

  const saveOverviewMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/studies/${studyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description, status, motivation }),
      });
      if (!response.ok) throw new Error("Failed to save overview");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      queryClient.invalidateQueries({ queryKey: ["studies"] });
      onOverviewSaved({ title, description, status, motivation });
      onSaveSuccess("overview");
    },
  });

  const saveResearchQuestionsMutation = useMutation({
    mutationFn: async () => {
      const validQuestions = researchQuestions.filter((rq) => rq.question.trim() !== "");
      const response = await fetch(`/api/studies/${studyId}/research-questions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          researchQuestions: validQuestions.map((rq, index) => ({
            id: rq.id,
            question: rq.question,
            order: index,
          })),
        }),
      });
      if (!response.ok) throw new Error("Failed to save research questions");

      // Fetch updated study to get new RQ IDs
      const studyResponse = await fetch(`/api/studies/${studyId}`);
      const studyData = await studyResponse.json();
      return studyData.data.researchQuestions;
    },
    onSuccess: (savedRQs) => {
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      const updatedRQs = savedRQs.map((rq: any) => ({
        id: rq.id,
        question: rq.question,
        order: rq.order,
      }));
      onResearchQuestionsSaved(updatedRQs);
      onSaveSuccess("research-questions");
    },
  });

  const saveCriteriaMutation = useMutation({
    mutationFn: async () => {
      const validInclusion = inclusionCriteria.filter((ic) => ic.criterion.trim() !== "");
      const validExclusion = exclusionCriteria.filter((ec) => ec.criterion.trim() !== "");

      const response = await fetch(`/api/studies/${studyId}/parameters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inclusionCriteria: validInclusion,
          exclusionCriteria: validExclusion,
        }),
      });
      if (!response.ok) throw new Error("Failed to save criteria");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["parameters", studyId] });
      // Whether the criteria differ from those the papers were screened with
      queryClient.invalidateQueries({ queryKey: ["screening-runs", studyId] });
      onCriteriaSaved(inclusionCriteria, exclusionCriteria);
      onSaveSuccess("criteria");
    },
  });

  const handleSaveTab = (tab: TabKey) => {
    switch (tab) {
      case "overview":
        saveOverviewMutation.mutate();
        break;
      case "research-questions":
        saveResearchQuestionsMutation.mutate();
        break;
      case "criteria":
        saveCriteriaMutation.mutate();
        break;
    }
  };

  const isSaving = (tab: TabKey): boolean => {
    switch (tab) {
      case "overview":
        return saveOverviewMutation.isPending;
      case "research-questions":
        return saveResearchQuestionsMutation.isPending;
      case "criteria":
        return saveCriteriaMutation.isPending;
      default:
        return false;
    }
  };

  const hasError = (tab: TabKey): boolean => {
    switch (tab) {
      case "overview":
        return saveOverviewMutation.isError;
      case "research-questions":
        return saveResearchQuestionsMutation.isError;
      case "criteria":
        return saveCriteriaMutation.isError;
      default:
        return false;
    }
  };

  return {
    handleSaveTab,
    isSaving,
    hasError,
  };
}
