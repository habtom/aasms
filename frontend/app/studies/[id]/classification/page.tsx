"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { ClassificationRuns } from "@/components/classification/runs-table";
import {
  classificationKey,
  loadClassification,
  RunPanel,
} from "@/components/classification/run-panel";
import { SchemeHistory } from "@/components/classification/scheme-history";
import { SchemeList } from "@/components/classification/scheme-list";
import { SecondPerson } from "@/components/classification/second-person";
import { StudyLayout } from "@/components/layout/study-layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** From the scheme to the classified papers: set up, run, check, code, compare. */
export default function ClassificationPage() {
  const studyId = useParams().id as string;
  const { data, error } = useQuery({
    queryKey: classificationKey(studyId),
    queryFn: () => loadClassification(studyId),
  });

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={data?.study.title ?? "Loading..."}
      studyStatus={data?.study.status}
    >
      <div className="container mx-auto space-y-6 px-4 py-6">
        <div>
          <h1 className="text-2xl font-bold">Classification</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Where every included paper stands on the facets of the study. The models propose, with
            the words of the paper they go by; you decide what counts.
          </p>
        </div>
        {error ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <SchemeList studyId={studyId} overview={data} />
            <RunPanel studyId={studyId} overview={data} />
            {data.groups.included.classified + data.groups.kept.classified > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Check the answers</CardTitle>
                  <CardDescription>
                    What the text leaves open, what rests on words that are not in the paper, and
                    where the models differ. Your word stands, whatever later runs say.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-4">
                  <span className="text-2xl font-semibold tabular-nums" data-testid="to-check">
                    {data.toCheck}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {data.toCheck === 0
                      ? "Nothing waits for you."
                      : `answers on ${data.papersToCheck} ${data.papersToCheck === 1 ? "paper" : "papers"}`}
                  </span>
                  <Button asChild variant={data.toCheck > 0 ? "default" : "outline"}>
                    <Link href={`/studies/${studyId}/classification/check`}>
                      {data.toCheck > 0 ? "Check them" : "Go through the papers"}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            )}
            <SecondPerson studyId={studyId} overview={data} />
            {data.runs.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Runs</CardTitle>
                </CardHeader>
                <CardContent>
                  <ClassificationRuns runs={data.runs} />
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader>
                <CardTitle>How the scheme came about</CardTitle>
                <CardDescription>
                  A scheme changes while papers are read: categories are added, merged and split.
                  The paper should say how.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <SchemeHistory studyId={studyId} />
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </StudyLayout>
  );
}
