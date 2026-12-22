"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
} from "lucide-react";
import { FacetResultCard } from "@/components/classification/facet-result";
import { facetMarks, paperFacetsKey } from "@/components/classification/paper-classification";
import { classificationKey } from "@/components/classification/run-panel";
import { StudyLayout } from "@/components/layout/study-layout";
import { NotLoaded } from "@/components/shared/not-loaded";
import { PaperText } from "@/components/screening/paper-reading";
import { Button } from "@/components/ui/button";
import { needsCheck, REVIEW_WORDS } from "@/lib/classification";
import { getJson } from "@/lib/client";
import type { CheckQueue } from "@/lib/services/classification/overview";
import type { PaperFacets } from "@/lib/services/classification/paper-facets";

/**
 * Checking the classification paper by paper: the text with the quoted words marked on the
 * left, the facets on the right, those that wait for a person first. With ?all=1, or when
 * nothing waits, every classified paper.
 */
export default function CheckPage() {
  const studyId = useParams().id as string;
  const asked = useSearchParams();
  const queryClient = useQueryClient();
  const [all, setAll] = useState(asked.get("all") === "1");
  const [facetId, setFacetId] = useState("");
  const [index, setIndex] = useState(0);
  // Loaded once per visit: the list must not change under the reader
  const [visit] = useState(() => Date.now());
  const {
    data: queue,
    error,
    refetch,
  } = useQuery({
    queryKey: ["check-queue", studyId, visit],
    queryFn: () => getJson<CheckQueue>(`/api/studies/${studyId}/classification/papers`),
    staleTime: Infinity,
    meta: { shown: true },
  });
  // What was settled during this visit, by paper
  const [left, setLeft] = useState<Record<string, number>>({});

  const papers = useMemo(() => {
    const list = queue?.papers ?? [];
    const waiting = list.filter((p) => p.toCheck.some((r) => !facetId || r.facetId === facetId));
    return all ? list : waiting;
  }, [queue, all, facetId]);
  const paper = papers[Math.min(index, papers.length - 1)];
  const leftOf = useCallback(
    (p: CheckQueue["papers"][number]) => left[p.id] ?? p.toCheck.length,
    [left],
  );
  const open = papers.reduce((sum, p) => sum + leftOf(p), 0);

  const key = paperFacetsKey(studyId, paper?.id ?? "");
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => getJson<PaperFacets>(`/api/studies/${studyId}/sources/${paper!.id}/facets`),
    enabled: Boolean(paper),
  });
  const go = useCallback(
    (to: number) => {
      if (to < 0 || to >= papers.length) return;
      setIndex(to);
      window.scrollTo({ top: 0 });
      document.querySelector("main")?.scrollTo({ top: 0 });
    },
    [papers.length],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || e.metaKey || e.ctrlKey)
        return;
      if (e.key === "ArrowLeft") go(index - 1);
      if (e.key === "ArrowRight") go(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, index]);

  const changed = (updated: PaperFacets) => {
    queryClient.setQueryData(key, updated);
    const waiting = updated.facets.filter((f) => f.result && needsCheck(f.result)).length;
    setLeft((l) => ({ ...l, [updated.paper.id]: waiting }));
    for (const k of [classificationKey(studyId), ["progress", studyId]]) {
      queryClient.invalidateQueries({ queryKey: k });
    }
  };

  // Facets that wait come first; those settled on this visit stay where they are
  const order = useMemo(() => {
    const waiting = new Set(paper?.toCheck.map((r) => r.facetId) ?? []);
    return (data?.facets ?? [])
      .map((item, i) => ({ item, number: i + 1 }))
      .sort((a, b) => Number(waiting.has(b.item.facet.id)) - Number(waiting.has(a.item.facet.id)));
  }, [data, paper]);

  return (
    <StudyLayout studyId={studyId} studyTitle={queue?.study ?? "Classification"}>
      <div className="container mx-auto space-y-5 px-4 py-6">
        <div>
          <Link
            href={`/studies/${studyId}/classification`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Classification
          </Link>
          <h1 className="mt-1 text-xl font-bold">Check the answers</h1>
        </div>
        {!queue ? (
          <NotLoaded what="study" error={error} onRetry={refetch} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <select
                aria-label="Which papers"
                value={all ? "all" : "open"}
                onChange={(e) => {
                  setAll(e.target.value === "all");
                  setIndex(0);
                }}
                className="h-9 rounded-md border bg-background px-3"
              >
                <option value="open">Papers with answers to check</option>
                <option value="all">All classified papers</option>
              </select>
              {!all && (
                <select
                  aria-label="Which facet"
                  value={facetId}
                  onChange={(e) => {
                    setFacetId(e.target.value);
                    setIndex(0);
                  }}
                  className="h-9 rounded-md border bg-background px-3"
                >
                  <option value="">Every facet</option>
                  {queue.facets.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
              <span className="text-muted-foreground tabular-nums" data-testid="check-progress">
                {papers.length > 0 && `Paper ${papers.indexOf(paper!) + 1} of ${papers.length}, `}
                {open} {open === 1 ? "answer" : "answers"} to check
              </span>
              <div className="ml-auto flex gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={index === 0}
                  onClick={() => go(index - 1)}
                >
                  <ChevronLeft className="h-4 w-4" />
                  Back
                </Button>
                <Button
                  size="sm"
                  variant={paper && leftOf(paper) === 0 ? "default" : "outline"}
                  disabled={index >= papers.length - 1}
                  onClick={() => go(index + 1)}
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {!paper ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border py-12 text-center">
                <CheckCircle2 className="h-10 w-10 text-green-600" />
                <p className="text-lg font-medium">Nothing waits for you here</p>
                {queue.papers.length > 0 && !all && (
                  <Button variant="outline" onClick={() => setAll(true)}>
                    Go through all {queue.papers.length} papers
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_28rem]">
                <div className="min-w-0 space-y-4 lg:sticky lg:top-4">
                  {data ? (
                    <>
                      <PaperText paper={data.paper} marks={facetMarks(data)} />
                      {data.paper.keywords.length > 0 && (
                        <p className="text-sm text-muted-foreground">
                          Keywords: {data.paper.keywords.join(", ")}
                        </p>
                      )}
                      <div className="flex gap-4 text-sm">
                        {data.paper.hasPdf && (
                          <a
                            href={`/api/studies/${studyId}/sources/${data.paper.id}/content`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 underline underline-offset-2"
                          >
                            <FileText className="h-4 w-4" />
                            Open the PDF
                          </a>
                        )}
                        <Link
                          href={`/studies/${studyId}/sources/${data.paper.id}`}
                          className="underline underline-offset-2"
                        >
                          The paper&apos;s page
                        </Link>
                      </div>
                    </>
                  ) : (
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  )}
                </div>
                <div className="space-y-3">
                  {leftOf(paper) > 0 && (
                    <p className="text-sm text-muted-foreground">
                      {[
                        ...new Set(paper.toCheck.map((r) => REVIEW_WORDS[r.review] ?? r.review)),
                      ].join(". ")}
                      .
                    </p>
                  )}
                  {order.map(({ item, number }) => (
                    <FacetResultCard
                      key={`${paper.id}-${item.facet.id}`}
                      studyId={studyId}
                      sourceId={paper.id}
                      item={item}
                      mark={`F${number}`}
                      onChanged={changed}
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </StudyLayout>
  );
}
