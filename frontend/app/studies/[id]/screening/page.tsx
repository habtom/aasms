"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { StudyLayout } from "@/components/layout/study-layout";
import { ScreeningRuns, type RunRecord } from "@/components/screening/screening-runs";
import { ScreeningEvaluation } from "@/components/screening/screening-evaluation";
import { ScreenAgain } from "@/components/screening/screen-again";
import { SearchCheck } from "@/components/screening/search-check";
import { StabilityCheck } from "@/components/screening/stability-check";

interface RunsResponse {
  study: { id: string; title: string; status: string };
  runs: RunRecord[];
  criteriaChanged: boolean;
}

/**
 * The record of the screening: every run and, below it, how it compares with people,
 * how stable its verdicts are, and whether the search found the papers known to be
 * relevant.
 */
export default function ScreeningPage() {
  const params = useParams();
  const studyId = params.id as string;

  const { data, isLoading } = useQuery<RunsResponse>({
    queryKey: ["screening-runs", studyId],
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/screening-runs`);
      if (!res.ok) throw new Error("Failed to load the screening runs");
      return res.json();
    },
    refetchInterval: 15_000,
  });

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={data?.study.title ?? "Screening"}
      studyStatus={data?.study.status}
    >
      <div className="container mx-auto px-4 py-6 space-y-10">
        <div>
          <h1 className="text-2xl font-bold">Screening</h1>
          <p className="text-muted-foreground text-sm mt-1">
            What each screening ran with, how it compares with a person&apos;s decisions, how stable
            its verdicts are, and whether the search found the papers known to be relevant
          </p>
        </div>
        <ScreeningRuns studyId={studyId} runs={data?.runs} isLoading={isLoading}>
          <ScreenAgain studyId={studyId} criteriaChanged={data?.criteriaChanged ?? false} />
        </ScreeningRuns>
        <ScreeningEvaluation studyId={studyId} />
        <StabilityCheck studyId={studyId} />
        <SearchCheck studyId={studyId} />
      </div>
    </StudyLayout>
  );
}
