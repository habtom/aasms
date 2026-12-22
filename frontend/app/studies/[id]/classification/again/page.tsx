"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, ChevronLeft, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AnswerForm,
  emptyAnswer,
  missing,
  toRequest,
  type Answer,
} from "@/components/classification/answer-form";
import { classificationKey } from "@/components/classification/run-panel";
import { StudyLayout } from "@/components/layout/study-layout";
import { NotLoaded } from "@/components/shared/not-loaded";
import { PaperText } from "@/components/screening/paper-reading";
import { Button } from "@/components/ui/button";
import { getJson, sendJson } from "@/lib/client";
import type { ClassificationSet } from "@/lib/services/classification/reference";

type Paper = ClassificationSet["papers"][number];

/** What the person had answered on a paper before, or empty forms. */
const startOf = (set: ClassificationSet, paper: Paper): Record<string, Answer> =>
  Object.fromEntries(
    set.facets.map((facet) => {
      const before = paper.answers.find((a) => a.facetId === facet.id);
      if (!before) return [facet.id, emptyAnswer(facet)];
      return [
        facet.id,
        {
          outcome: before.outcome === "FAILED" ? null : before.outcome,
          categoryIds: before.categoryIds,
          conditions: before.conditions,
          concepts: [],
        },
      ];
    }),
  );

/** One person places the papers of a sample on the facets, without seeing any answer. */
export default function ClassifyAgainPage() {
  const studyId = useParams().id as string;
  const query = useSearchParams();
  const [setId, rater] = [query.get("set") ?? "", query.get("as") ?? ""];
  const [visit] = useState(() => Date.now());
  const { data, error, refetch } = useQuery({
    queryKey: ["classification-set", setId, rater, visit],
    queryFn: () =>
      getJson<{ set: ClassificationSet }>(
        `/api/studies/${studyId}/classification/sets/${setId}?rater=${encodeURIComponent(rater)}`,
      ),
    staleTime: Infinity,
    meta: { shown: true },
  });
  return (
    <StudyLayout studyId={studyId} studyTitle={data?.set.study ?? "Classification"}>
      <div className="container mx-auto space-y-5 px-4 py-6">
        <div>
          <Link
            href={`/studies/${studyId}/classification`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Classification
          </Link>
          <h1 className="mt-1 text-xl font-bold">
            {data ? `${data.set.name}, classified by ${rater}` : "Classify a sample"}
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Without help from an AI or another reader. Go by the definitions; when the abstract does
            not say, look into the paper.
          </p>
        </div>
        {!data ? (
          <NotLoaded
            what="sample"
            error={error}
            onRetry={refetch}
            back={{ href: `/studies/${studyId}/classification`, label: "Classification" }}
          />
        ) : (
          <Desk studyId={studyId} rater={rater} set={data.set} />
        )}
      </div>
    </StudyLayout>
  );
}

function Desk({ studyId, rater, set }: { studyId: string; rater: string; set: ClassificationSet }) {
  const queryClient = useQueryClient();
  const [papers, setPapers] = useState(set.papers);
  const firstOpen = papers.findIndex((p) => p.answers.length === 0);
  const [index, setIndex] = useState(Math.max(0, firstOpen));
  const [finished, setFinished] = useState(papers.length > 0 && firstOpen === -1);
  const [answers, setAnswers] = useState<Record<string, Answer>>(() =>
    papers.length ? startOf(set, papers[Math.max(0, firstOpen)]) : {},
  );
  const [saving, setSaving] = useState(false);
  const startedAt = useRef(0);
  useEffect(() => {
    startedAt.current = Date.now();
  }, [index]);
  const paper = papers[index];
  if (!paper) return <p className="text-sm text-muted-foreground">The sample is empty.</p>;

  const go = (to: number, list = papers) => {
    setFinished(false);
    setIndex(to);
    setAnswers(startOf(set, list[to]));
    document.querySelector("main")?.scrollTo({ top: 0 });
  };
  const open = set.facets.filter((f) => missing(f, answers[f.id], true));
  const done = papers.filter((p) => p.answers.length > 0).length;

  const save = async () => {
    setSaving(true);
    try {
      const given = set.facets.map((facet) => ({
        facetId: facet.id,
        ...toRequest(facet, answers[facet.id]),
        conditions: answers[facet.id].conditions,
      }));
      await sendJson("PUT", `/api/studies/${studyId}/classification/reference`, {
        sourceId: paper.id,
        rater,
        seconds: Math.min(1800, (Date.now() - startedAt.current) / 1000),
        answers: given,
      });
      const updated = papers.map((p, i) =>
        i === index
          ? {
              ...p,
              answers: given.map((g) => ({
                facetId: g.facetId,
                outcome: g.outcome,
                categoryIds: g.categoryIds,
                conditions: g.conditions,
                note: null,
              })),
            }
          : p,
      );
      setPapers(updated);
      queryClient.invalidateQueries({ queryKey: classificationKey(studyId) });
      const next = [...updated.keys()].find((i) => i > index && updated[i].answers.length === 0);
      const any = next ?? updated.findIndex((p) => p.answers.length === 0);
      if (any === -1) setFinished(true);
      else go(any, updated);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The answers were not saved");
    } finally {
      setSaving(false);
    }
  };

  if (finished) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border py-12 text-center">
        <CheckCircle2 className="h-10 w-10 text-green-600" />
        <p className="text-lg font-medium">All {papers.length} papers are classified</p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => go(0)}>
            Go through them again
          </Button>
          <Button asChild>
            <Link href={`/studies/${studyId}/classification`}>Done</Link>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 text-sm">
        <Button size="sm" variant="outline" disabled={index === 0} onClick={() => go(index - 1)}>
          <ChevronLeft className="h-4 w-4" />
          Back
        </Button>
        <span className="tabular-nums text-muted-foreground" data-testid="again-progress">
          Paper {index + 1} of {papers.length}, {done} classified
        </span>
      </div>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_28rem]">
        <div className="min-w-0 space-y-4 lg:sticky lg:top-4">
          <PaperText paper={paper} showQuotes={false} />
          {paper.keywords.length > 0 && (
            <p className="text-sm text-muted-foreground">Keywords: {paper.keywords.join(", ")}</p>
          )}
          {paper.hasPdf && (
            <a
              href={`/api/studies/${studyId}/sources/${paper.id}/content`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm underline underline-offset-2"
            >
              <FileText className="h-4 w-4" />
              Open the PDF
            </a>
          )}
        </div>
        <div className="space-y-5">
          {set.facets.map((facet) => (
            <section key={facet.id} aria-label={facet.name} className="space-y-2">
              <h4 className="text-sm font-semibold">{facet.name}</h4>
              {facet.description && (
                <p className="text-sm text-muted-foreground">{facet.description}</p>
              )}
              <AnswerForm
                facet={facet}
                categoriesOnly
                value={answers[facet.id]}
                onChange={(answer) => setAnswers((a) => ({ ...a, [facet.id]: answer }))}
              />
            </section>
          ))}
          <div className="sticky bottom-0 border-t bg-background py-3">
            <Button className="w-full" disabled={saving || open.length > 0} onClick={save}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save and go on
            </Button>
            {open.length > 0 && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                Still open: {open.map((f) => f.name).join(", ")}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
