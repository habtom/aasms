"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { StudyLayout } from "@/components/layout/study-layout";
import { FindFree } from "@/components/pdfs/find-free";
import { pdfsKey } from "@/components/pdfs/keys";
import { MissingList } from "@/components/pdfs/missing-list";
import { UploadMany } from "@/components/pdfs/upload-many";
import { LiveRuns } from "@/components/screening/live-run";
import { NotLoaded } from "@/components/shared/not-loaded";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getJson } from "@/lib/client";
import type { PdfOverview } from "@/lib/services/pdfs/overview";
import { plural } from "@/lib/utils";

/** The PDFs of the papers: find the free ones, get the others by hand, store them. */
export default function PdfsPage() {
  const studyId = useParams().id as string;
  const { data, error, refetch } = useQuery({
    queryKey: pdfsKey(studyId),
    queryFn: () => getJson<PdfOverview>(`/api/studies/${studyId}/pdfs`),
    // The list grows shorter while the search goes on
    refetchInterval: (query) => (query.state.data?.running ? 4000 : false),
    // And when a person comes back from a library, where the extension attached a PDF
    refetchOnWindowFocus: true,
    meta: { shown: true },
  });
  const needed = data?.missing.filter((p) => p.stage !== "waiting") ?? [];
  const waiting = data?.missing.filter((p) => p.stage === "waiting") ?? [];
  const there = data ? data.wanted - needed.length : 0;

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={data?.study.title ?? "Loading..."}
      studyStatus={data?.study.status}
    >
      <div className="container mx-auto space-y-6 px-4 py-6">
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-3 mb-2">
            <Link href={`/studies/${studyId}/sources`}>← Back to Sources</Link>
          </Button>
          <h1 className="text-2xl font-bold">PDFs of the papers</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            The full-text screening and the classification read them. The study needs those of the
            papers that passed title and abstract.
          </p>
        </div>
        {!data ? (
          <NotLoaded what="study" error={error} onRetry={refetch} />
        ) : (
          <>
            {data.wanted > 0 && (
              <div className="space-y-1.5 text-sm" data-testid="pdfs-there">
                <p>
                  <span className="font-semibold tabular-nums">
                    {there} of {plural(data.wanted, "paper")}
                  </span>{" "}
                  {there === 1 && data.wanted === 1 ? "has its PDF" : "have their PDF"}
                  {data.there.length > 0 &&
                    `: ${data.there.map((t) => `${t.from} ${t.papers}`).join(", ")}`}
                  .
                </p>
                <div className="h-2 max-w-3xl overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-green-600"
                    style={{ width: `${(there / data.wanted) * 100}%` }}
                  />
                </div>
                {data.ready > 0 && (
                  <p>
                    <Link
                      href={`/studies/${studyId}/sources?filter=pending`}
                      className="underline underline-offset-2"
                    >
                      Screen {plural(data.ready, "full text")}
                    </Link>{" "}
                    <span className="text-muted-foreground">
                      {needed.length > 0
                        ? "now, or all in one run once the others are there."
                        : "now: every paper that passed title and abstract has its PDF."}
                    </span>
                  </p>
                )}
                {data.withoutText.length > 0 && (
                  <div
                    data-testid="pdfs-without-text"
                    className="max-w-3xl rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                  >
                    <p>
                      {data.withoutText.length === 1
                        ? "1 stored PDF holds no text. No model is asked about it: the paper waits for a copy with text, which you can upload below, or for your decision on its page."
                        : `${data.withoutText.length} stored PDFs hold no text. No model is asked about them: the papers wait for copies with text, which you can upload below, or for your decision on their pages.`}
                    </p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {data.withoutText.map((paper) => (
                        <li key={paper.id}>
                          <Link
                            href={`/studies/${studyId}/sources/${paper.id}`}
                            className="underline underline-offset-2"
                          >
                            {paper.title}
                          </Link>
                          : {paper.why}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            <LiveRuns studyId={studyId} kinds={["pdfs"]} />
            {data.missing.length > 0 && <FindFree studyId={studyId} overview={data} />}
            <Card>
              <CardHeader>
                <CardTitle>Upload PDFs</CardTitle>
                <CardDescription className="max-w-3xl">
                  Those you have saved yourself, for example from your library. Each one is matched
                  with its paper by the DOI or the title on its first pages.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <UploadMany studyId={studyId} missing={data.missing} />
              </CardContent>
            </Card>
            {needed.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>{plural(needed.length, "PDF")} still missing</CardTitle>
                  <CardDescription className="max-w-3xl">
                    Open the page of a paper, signed in through your library where it is not free,
                    and save its PDF for the upload, or click the Chrome extension of this tool
                    there, which puts it here. One by one: libraries do not allow downloading in
                    bulk.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="flex flex-wrap gap-2">
                    <Button asChild size="sm" variant="outline">
                      <a href={`/api/studies/${studyId}/pdfs?download=1`}>
                        <Download />
                        This list as a table (CSV)
                      </a>
                    </Button>
                    <Button asChild size="sm" variant="outline">
                      <a
                        href={`/api/studies/${studyId}/sources/export?format=ris&filter=missing_pdf`}
                      >
                        <Download />
                        For a reference manager (RIS)
                      </a>
                    </Button>
                  </div>
                  <MissingList studyId={studyId} papers={needed} />
                </CardContent>
              </Card>
            )}
            {data.wanted === 0 && (
              <p className="text-sm text-muted-foreground">
                No paper has passed title and abstract yet
                {waiting.length > 0 &&
                  `. ${plural(waiting.length, "paper")} without a PDF ${waiting.length === 1 ? "is" : "are"} not decided`}
                .
              </p>
            )}
          </>
        )}
      </div>
    </StudyLayout>
  );
}
