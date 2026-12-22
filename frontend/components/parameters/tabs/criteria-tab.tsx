"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle } from "lucide-react";
import { CriteriaEditor, Criterion } from "@/components/parameters/criteria-editor";
import { getJson } from "@/lib/client";
import { criterionName } from "@/lib/plain-verdict";
import type { TabSave } from "@/hooks/use-parameters-form";
import { SaveButton, SaveError } from "./save-button";

interface CriteriaTabProps {
  studyId: string;
  inclusionCriteria: Criterion[];
  exclusionCriteria: Criterion[];
  onInclusionChange: (value: Criterion[]) => void;
  onExclusionChange: (value: Criterion[]) => void;
  save: TabSave;
}

/**
 * Selection Criteria tab content - displays inclusion and exclusion criteria
 */
export function CriteriaTab({
  studyId,
  inclusionCriteria,
  exclusionCriteria,
  onInclusionChange,
  onExclusionChange,
  save,
}: CriteriaTabProps) {
  // Whether papers were screened with another wording than the stored one
  const { data } = useQuery({
    queryKey: ["screening-runs", studyId],
    queryFn: () => getJson<{ criteriaChanged: boolean }>(`/api/studies/${studyId}/screening-runs`),
  });
  // Reasons, votes and tables tell the criteria apart by these names
  const names = [
    ...inclusionCriteria.map((c, i) => criterionName(c.criterion, "I", i).label),
    ...exclusionCriteria.map((c, i) => criterionName(c.criterion, "E", i).label),
  ];
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  return (
    <>
      {twice && (
        <div className="mb-4 flex max-w-6xl items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Two criteria are called {twice}. The reasons, votes and tables tell criteria apart by
            their names: give each its own, or leave the names out of the text.
          </p>
        </div>
      )}
      {data?.criteriaChanged && !save.hasChanges && (
        <div className="mb-4 flex max-w-6xl items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Papers were screened with an earlier wording of these criteria, and they keep those
            verdicts. When the wording is settled, screen them again on the{" "}
            <Link href={`/studies/${studyId}/screening`} className="font-medium underline">
              Screening
            </Link>{" "}
            page.
          </p>
        </div>
      )}
      <div className="flex justify-end mb-4 max-w-6xl">
        <SaveButton tab="criteria" save={save} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-6xl">
        <Card className="border-l-4 border-l-green-500">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-700">
                Include
              </span>
              Inclusion Criteria
            </CardTitle>
            <CardDescription>Define criteria for including sources in the study</CardDescription>
          </CardHeader>
          <CardContent>
            <CriteriaEditor
              type="inclusion"
              value={inclusionCriteria}
              onChange={onInclusionChange}
            />
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-red-500">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded text-xs font-medium bg-red-100 text-red-700">
                Exclude
              </span>
              Exclusion Criteria
            </CardTitle>
            <CardDescription>Define criteria for excluding sources from the study</CardDescription>
          </CardHeader>
          <CardContent>
            <CriteriaEditor
              type="exclusion"
              value={exclusionCriteria}
              onChange={onExclusionChange}
            />
          </CardContent>
        </Card>
      </div>

      <SaveError save={save} />
    </>
  );
}
