"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { StudyLayout } from "@/components/layout/study-layout";
import { ScreeningRuns, type RunRecord } from "@/components/screening/screening-runs";
import { FixedSetupCard, useFixSetup, type FixedSummary } from "@/components/screening/fixed-setup";
import { ScreeningEvaluation } from "@/components/screening/screening-evaluation";
import { ScreenAgain } from "@/components/screening/screen-again";
import { SearchCheck } from "@/components/screening/search-check";
import { StabilityCheck } from "@/components/screening/stability-check";
import { getJson } from "@/lib/client";

interface RunsResponse {
  study: { id: string; title: string; status: string };
  runs: RunRecord[];
  criteriaChanged: boolean;
  fixedSetup: FixedSummary | null;
}

const PARTS = [
  { id: "runs", label: "Runs" },
  { id: "person", label: "Compared with a person" },
  { id: "stability", label: "Stability check" },
  { id: "search", label: "Search check" },
];

/**
 * The record of the screening: every run and, below it, how it compares with people,
 * how stable its verdicts are, and whether the search found the papers known to be
 * relevant.
 */
export default function ScreeningPage() {
  const params = useParams();
  const studyId = params.id as string;

  const { data } = useQuery({
    queryKey: ["screening-runs", studyId],
    queryFn: () => getJson<RunsResponse>(`/api/studies/${studyId}/screening-runs`),
    refetchInterval: 15_000,
  });
  const fixSetup = useFixSetup(studyId, data?.fixedSetup);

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
          <nav aria-label="On this page" className="mt-3 flex flex-wrap gap-2">
            {PARTS.map((part) => (
              <a
                key={part.id}
                href={`#${part.id}`}
                className="rounded-full border px-3 py-1 text-[13px] hover:bg-muted"
              >
                {part.label}
              </a>
            ))}
          </nav>
        </div>
        <div id="runs" className="scroll-mt-6">
          <ScreeningRuns
            studyId={studyId}
            runs={data?.runs}
            onFixSetup={fixSetup.ask}
            fixing={fixSetup.fixing}
          >
            <ScreenAgain studyId={studyId} criteriaChanged={data?.criteriaChanged ?? false} />
            {data && (
              <FixedSetupCard
                studyId={studyId}
                fixed={data.fixedSetup}
                hasRuns={data.runs.some((run) => run.stage === "SCREENING")}
              />
            )}
          </ScreeningRuns>
          {fixSetup.dialog}
        </div>
        <div id="person" className="scroll-mt-6">
          <ScreeningEvaluation studyId={studyId} />
        </div>
        <div id="stability" className="scroll-mt-6">
          <StabilityCheck studyId={studyId} />
        </div>
        <div id="search" className="scroll-mt-6">
          <SearchCheck studyId={studyId} />
        </div>
      </div>
    </StudyLayout>
  );
}
