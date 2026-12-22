"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ResearchQuestionsEditor,
  ResearchQuestion,
} from "@/components/parameters/research-questions-editor";
import type { TabSave } from "@/hooks/use-parameters-form";
import { SaveButton, SaveError } from "./save-button";

interface ResearchQuestionsTabProps {
  researchQuestions: ResearchQuestion[];
  onResearchQuestionsChange: (value: ResearchQuestion[]) => void;
  save: TabSave;
}

/**
 * Research Questions tab content
 */
export function ResearchQuestionsTab({
  researchQuestions,
  onResearchQuestionsChange,
  save,
}: ResearchQuestionsTabProps) {
  return (
    <>
      <Card className="max-w-4xl border-l-4 border-l-purple-500">
        <CardHeader className="flex flex-row items-start justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded text-xs font-medium bg-purple-100 text-purple-700">
                Research
              </span>
              Research Questions
            </CardTitle>
            <CardDescription className="mt-2">
              Define the research questions that guide your systematic mapping study
            </CardDescription>
          </div>
          <SaveButton tab="research-questions" save={save} />
        </CardHeader>
        <CardContent>
          <ResearchQuestionsEditor value={researchQuestions} onChange={onResearchQuestionsChange} />
        </CardContent>
      </Card>

      <SaveError save={save} />
    </>
  );
}
