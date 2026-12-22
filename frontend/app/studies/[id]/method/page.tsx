"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { ExportMenu } from "@/components/analysis/shared";
import { StudyLayout } from "@/components/layout/study-layout";
import { Actions } from "@/components/method/actions";
import { methodKey } from "@/components/method/keys";
import { Scores } from "@/components/method/scores";
import { Validity } from "@/components/method/validity";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getJson, saveFile } from "@/lib/client";
import type { MethodChecklist } from "@/lib/services/method/checklist";

/** How reliable the study's method is, after the checklist of Petersen et al. (2015). */
export default function MethodPage() {
  const studyId = useParams().id as string;
  const { data, error } = useQuery({
    queryKey: methodKey(studyId),
    queryFn: () => getJson<MethodChecklist>(`/api/studies/${studyId}/method`),
  });
  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={data?.study.title ?? "Loading..."}
      studyStatus={data?.study.status}
    >
      <div className="container mx-auto space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Method checklist</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              What makes a mapping study reliable, after Petersen, Vakkalanka and Kuzniarz (2015).
              The tool ticks what it finds in the study&apos;s data. Tick what you did elsewhere,
              and note how.
            </p>
          </div>
          {data && (
            <ExportMenu
              name="method-checklist"
              table={(format) =>
                saveFile(`/api/studies/${studyId}/paper-tables?table=checklist&format=${format}`)
              }
            />
          )}
        </div>
        {error ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Where the study stands</CardTitle>
              </CardHeader>
              <CardContent>
                <Scores checklist={data} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Actions</CardTitle>
              </CardHeader>
              <CardContent>
                <Actions studyId={studyId} actions={data.actions} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Threats to validity</CardTitle>
                <CardDescription>
                  Write a few sentences on each for the paper. The lines above each field are from
                  the study&apos;s data.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Validity studyId={studyId} kinds={data.validity} />
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </StudyLayout>
  );
}
