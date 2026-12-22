"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { StudyLayout } from "@/components/layout/study-layout";
import { LiveRuns } from "@/components/screening/live-run";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import { Candidates } from "@/components/snowballing/candidates";
import { CitationMap } from "@/components/snowballing/citation-map";
import { snowballingKey } from "@/components/snowballing/keys";
import { RoundsTable } from "@/components/snowballing/rounds-table";
import { StartRound } from "@/components/snowballing/start-round";
import { ScreeningResumeBanner } from "@/components/source/screening-resume-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useImport } from "@/context/import-context";
import { getJson } from "@/lib/client";
import type { SnowballingOverview } from "@/lib/services/snowballing/overview";

/** Rounds of snowballing: start, go through what was found, screen it, start again. */
export default function SnowballingPage() {
  const studyId = useParams().id as string;
  const { data, error } = useQuery({
    queryKey: snowballingKey(studyId),
    queryFn: () => getJson<SnowballingOverview>(`/api/studies/${studyId}/snowballing`),
    // The counts grow while the papers are looked up
    refetchInterval: (query) => (query.state.data?.running ? 3000 : false),
  });
  const last = data?.rounds.at(-1);
  const { resumeScreening } = useImport();
  // Papers just taken into the study, whose screening waits for a look at its cost
  const [taken, setTaken] = useState<string[]>([]);

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={data?.study.title ?? "Loading..."}
      studyStatus={data?.study.status}
    >
      <div className="container mx-auto space-y-6 px-4 py-6">
        <div>
          <h1 className="text-2xl font-bold">Snowballing</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            What the included papers cite, and what cites them, round by round until nothing new is
            found (Wohlin 2014). It reaches papers that use other words than the search string.
          </p>
        </div>
        {error ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <LiveRuns studyId={studyId} kinds={["snowballing"]} />
            {data.complete && (
              <div className="flex items-start gap-3 rounded-lg border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-900">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
                <p>
                  Round {last!.number} brought no new paper into the study: the snowballing ends
                  here. As a last step, write to the most active authors below and ask for papers
                  that are missing.
                </p>
              </div>
            )}
            {data.unfounded.length > 0 && (
              <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p>
                    Found only through papers that are no longer included. Going by the rules, they
                    would not be in the study without them:
                  </p>
                  <ul className="mt-1 list-disc pl-5">
                    {data.unfounded.map((p) => (
                      <li key={p.id}>
                        <Link
                          href={`/studies/${studyId}/sources/${p.id}`}
                          className="underline underline-offset-2"
                        >
                          {p.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            {last && (
              <Card>
                <CardHeader>
                  <CardTitle>Rounds</CardTitle>
                  <CardDescription>
                    Efficiency is the number of papers that were included for each new one that was
                    examined. It should fall from round to round.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <RoundsTable studyId={studyId} overview={data} />
                </CardContent>
              </Card>
            )}
            {last && last.found > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>What round {last.number} found</CardTitle>
                </CardHeader>
                <CardContent>
                  <Candidates
                    key={`${last.id}-${last.open > 0}`}
                    studyId={studyId}
                    round={last}
                    kinds={data.kinds}
                    onTaken={setTaken}
                  />
                </CardContent>
              </Card>
            )}
            {last && last.open === 0 && last.undecided > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>
                    {last.undecided} {last.undecided === 1 ? "paper" : "papers"} of this round still
                    to decide
                  </CardTitle>
                  <CardDescription>
                    They go the same way as all others: title and abstract, their PDFs, the full
                    text. Those that are included in the end are where round {last.number + 1}{" "}
                    starts.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScreeningResumeBanner studyId={studyId} />
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/studies/${studyId}/sources`}>Go to the sources</Link>
                  </Button>
                </CardContent>
              </Card>
            )}
            {!data.running && (!last || last.open === 0) && (
              <StartRound key={data.rounds.length} studyId={studyId} overview={data} />
            )}
            {data.citations.present > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Who cites whom</CardTitle>
                </CardHeader>
                <CardContent>
                  <CitationMap studyId={studyId} overview={data} />
                </CardContent>
              </Card>
            )}
            {last && data.activeAuthors.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>The most active authors</CardTitle>
                  <CardDescription>
                    Authors of more than one included paper. Once no round finds anything new, ask
                    them for further papers; with a new one, the snowballing starts again.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="flex flex-wrap gap-2 text-sm">
                    {data.activeAuthors.map((a) => (
                      <li key={a.name} className="rounded-md border px-2 py-0.5">
                        {a.name}{" "}
                        <span className="tabular-nums text-muted-foreground">{a.papers}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
          </>
        )}
        <ConfirmScreeningDialog
          open={taken.length > 0}
          onOpenChange={(open) => !open && setTaken([])}
          studyId={studyId}
          stage="SCREENING"
          sourceIds={taken}
          title={`Screen ${taken.length} ${taken.length === 1 ? "paper" : "papers"} of round ${last?.number}`}
          description="Their titles and abstracts, with the models and criteria of now, like those of any import. Later is fine, too: the Sources page offers it."
          onConfirm={(estimate) => void resumeScreening(studyId, taken, estimate)}
        />
      </div>
    </StudyLayout>
  );
}
