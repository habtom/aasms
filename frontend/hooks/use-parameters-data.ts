"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { ResearchQuestion } from "@/components/parameters/research-questions-editor";
import { Criterion } from "@/components/parameters/criteria-editor";

// API Types
interface Study {
  id: string;
  title: string;
  description: string | null;
  status: string;
  motivation: string | null;
  researchQuestions: Array<{
    id: string;
    question: string;
    order: number;
  }>;
}

interface Parameters {
  inclusionCriteria: Array<{
    criterion: string;
    order: number;
  }>;
  exclusionCriteria: Array<{
    criterion: string;
    order: number;
  }>;
}

// Fetch functions
async function fetchStudy(id: string): Promise<Study> {
  const response = await fetch(`/api/studies/${id}`);
  if (!response.ok) throw new Error("Failed to fetch study");
  const data = await response.json();
  return data.data;
}

async function fetchParameters(studyId: string): Promise<Parameters | null> {
  const response = await fetch(`/api/studies/${studyId}/parameters`);
  if (!response.ok) throw new Error("Failed to fetch parameters");
  const data = await response.json();
  return data.data;
}

export interface ParametersFormData {
  title: string;
  description: string;
  status: string;
  motivation: string;
  researchQuestions: ResearchQuestion[];
  inclusionCriteria: Criterion[];
  exclusionCriteria: Criterion[];
}

export interface UseParametersDataResult {
  // Raw API data
  study: Study | undefined;
  parameters: Parameters | null | undefined;

  // Loading states
  isLoading: boolean;
  studyLoading: boolean;
  parametersLoading: boolean;

  // Errors
  studyError: Error | null;

  // Computed initial form data
  initialFormData: ParametersFormData | null;
}

/**
 * Custom hook for fetching all parameters page data.
 * Handles study and parameters data fetching.
 */
export function useParametersData(studyId: string): UseParametersDataResult {
  const {
    data: study,
    isLoading: studyLoading,
    isFetching: studyFetching,
    error: studyError,
  } = useQuery({
    queryKey: ["study", studyId],
    queryFn: () => fetchStudy(studyId),
  });

  const {
    data: parameters,
    isLoading: parametersLoading,
    isFetching: parametersFetching,
  } = useQuery({
    queryKey: ["parameters", studyId],
    queryFn: () => fetchParameters(studyId),
    enabled: !!study,
  });

  // The form starts from what is stored now, not from what an earlier visit left in memory
  const settled = !studyFetching && !parametersFetching && !parametersLoading;
  const initialFormData = useMemo<ParametersFormData | null>(() => {
    if (!study || !settled) return null;

    return {
      title: study.title,
      description: study.description || "",
      status: study.status,
      motivation: study.motivation || "",
      researchQuestions: study.researchQuestions.map((rq) => ({
        id: rq.id,
        question: rq.question,
        order: rq.order,
      })),
      inclusionCriteria: parameters
        ? parameters.inclusionCriteria.map((ic) => ({
            criterion: ic.criterion,
            order: ic.order,
          }))
        : [],
      exclusionCriteria: parameters
        ? parameters.exclusionCriteria.map((ec) => ({
            criterion: ec.criterion,
            order: ec.order,
          }))
        : [],
    };
  }, [study, parameters, settled]);

  const isLoading = studyLoading || parametersLoading;

  return {
    study,
    parameters,
    isLoading,
    studyLoading,
    parametersLoading,
    studyError,
    initialFormData,
  };
}

export type { Study, Parameters };
