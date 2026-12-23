"use client";

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Save, X as XIcon, Edit } from "lucide-react";
import { InclusionExclusionView } from "./inclusion-exclusion-view";
import { VotedPaper } from "./reply-as-it-came";
import { InclusionExclusionEditor } from "./inclusion-exclusion-editor";
import { AnalysisData, CriterionEval } from "./types";
import { sendJson } from "@/lib/client";

interface SourceAnalysisPanelProps {
  studyId: string;
  sourceId: string;
  analysis: AnalysisData;
  loadingInclusion?: boolean;
}

export function SourceAnalysisPanel({
  studyId,
  sourceId,
  analysis: initialAnalysis,
  loadingInclusion = false,
}: SourceAnalysisPanelProps) {
  const queryClient = useQueryClient();

  const normalizeCriteria = (criteria?: CriterionEval[]) =>
    (criteria || []).map((c) => ({
      ...c,
      fulfilled: typeof c.fulfilled === "boolean" ? c.fulfilled : Boolean(c.decision),
    }));

  const [isEditingInclusion, setIsEditingInclusion] = useState(false);

  const [inclusionRecommendation, setInclusionRecommendation] = useState(
    initialAnalysis.inclusionRecommendation,
  );
  const [inclusionReasoning, setInclusionReasoning] = useState(initialAnalysis.inclusionReasoning);
  const [exclusionReasoning, setExclusionReasoning] = useState(initialAnalysis.exclusionReasoning);
  const [confidenceScore, setConfidenceScore] = useState(initialAnalysis.confidenceScore);
  const [inclusionCriteria, setInclusionCriteria] = useState<CriterionEval[]>(
    normalizeCriteria(initialAnalysis.inclusionCriteria),
  );
  const [exclusionCriteria, setExclusionCriteria] = useState<CriterionEval[]>(
    normalizeCriteria(initialAnalysis.exclusionCriteria),
  );
  const [relevanceScore, setRelevanceScore] = useState(initialAnalysis.relevanceScore || 0.5);
  const [qualityNotes, setQualityNotes] = useState(initialAnalysis.qualityNotes || "");

  // Keep inclusion/exclusion state in sync unless the user is actively editing that section
  useEffect(() => {
    if (!isEditingInclusion) {
      setInclusionRecommendation(initialAnalysis.inclusionRecommendation);
      setInclusionReasoning(initialAnalysis.inclusionReasoning);
      setExclusionReasoning(initialAnalysis.exclusionReasoning);
      setConfidenceScore(initialAnalysis.confidenceScore);
      setInclusionCriteria(normalizeCriteria(initialAnalysis.inclusionCriteria));
      setExclusionCriteria(normalizeCriteria(initialAnalysis.exclusionCriteria));
      setRelevanceScore(initialAnalysis.relevanceScore || 0.5);
      setQualityNotes(initialAnalysis.qualityNotes || "");
    }
  }, [initialAnalysis, isEditingInclusion]);

  const inclusionMutation = useMutation({
    mutationFn: () =>
      sendJson("PUT", `/api/studies/${studyId}/sources/${sourceId}/analysis/inclusion-exclusion`, {
        inclusionRecommendation,
        inclusionReasoning,
        exclusionReasoning,
        confidenceScore,
        relevanceScore,
        qualityNotes,
        inclusionCriteria,
        exclusionCriteria,
      }),
    meta: { shown: true },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["source", studyId, sourceId] });
      queryClient.invalidateQueries({ queryKey: ["analysis", studyId, sourceId] });
      setIsEditingInclusion(false);
    },
  });

  const handleCancelInclusion = () => {
    setInclusionRecommendation(initialAnalysis.inclusionRecommendation);
    setInclusionReasoning(initialAnalysis.inclusionReasoning);
    setExclusionReasoning(initialAnalysis.exclusionReasoning);
    setConfidenceScore(initialAnalysis.confidenceScore);
    setInclusionCriteria(normalizeCriteria(initialAnalysis.inclusionCriteria));
    setExclusionCriteria(normalizeCriteria(initialAnalysis.exclusionCriteria));
    setRelevanceScore(initialAnalysis.relevanceScore || 0.5);
    setQualityNotes(initialAnalysis.qualityNotes || "");
    setIsEditingInclusion(false);
  };

  return (
    <div className="space-y-6">
      {/* Inclusion / Exclusion */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0">
          <div>
            <CardTitle>Inclusion/Exclusion Evaluation</CardTitle>
            <CardDescription>Assessment against study criteria</CardDescription>
          </div>
          {!isEditingInclusion ? (
            <Button
              onClick={() => setIsEditingInclusion(true)}
              variant="outline"
              size="sm"
              disabled={loadingInclusion}
            >
              <Edit className="h-4 w-4 mr-2" />
              Edit
            </Button>
          ) : (
            <div className="flex gap-2">
              <Button
                onClick={() => inclusionMutation.mutate()}
                size="sm"
                disabled={inclusionMutation.isPending || loadingInclusion}
              >
                <Save className="h-4 w-4 mr-2" />
                {inclusionMutation.isPending ? "Saving..." : "Save"}
              </Button>
              <Button
                onClick={handleCancelInclusion}
                variant="outline"
                size="sm"
                disabled={inclusionMutation.isPending || loadingInclusion}
              >
                <XIcon className="h-4 w-4 mr-2" />
                Cancel
              </Button>
            </div>
          )}
        </CardHeader>
        {isEditingInclusion ? (
          <InclusionExclusionEditor
            inclusionCriteria={inclusionCriteria}
            exclusionCriteria={exclusionCriteria}
            inclusionRecommendation={inclusionRecommendation}
            inclusionReasoning={inclusionReasoning}
            exclusionReasoning={exclusionReasoning}
            confidenceScore={confidenceScore}
            onChangeInclusionCriteria={setInclusionCriteria}
            onChangeExclusionCriteria={setExclusionCriteria}
            onChangeInclusionRecommendation={setInclusionRecommendation}
            onChangeInclusionReasoning={setInclusionReasoning}
            onChangeExclusionReasoning={setExclusionReasoning}
            onChangeConfidenceScore={setConfidenceScore}
            disabled={loadingInclusion}
            loading={loadingInclusion}
          />
        ) : (
          <VotedPaper.Provider value={{ studyId, sourceId }}>
            <InclusionExclusionView
              analysis={{
                inclusionCriteria,
                exclusionCriteria,
                inclusionRecommendation,
                inclusionReasoning,
                exclusionReasoning,
                confidenceScore,
                relevanceScore,
                qualityNotes,
                votingEnabled: initialAnalysis.votingEnabled,
                votingSummary: initialAnalysis.votingSummary,
              }}
              loading={loadingInclusion}
            />
          </VotedPaper.Provider>
        )}
      </Card>

      {inclusionMutation.error && (
        <Card>
          <CardContent>
            <p className="text-sm text-destructive">{inclusionMutation.error.message}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
