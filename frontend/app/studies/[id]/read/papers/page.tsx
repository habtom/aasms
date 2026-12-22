"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Loader2 } from "lucide-react";
import { StudyLayout } from "@/components/layout/study-layout";
import { Button } from "@/components/ui/button";
import { ReadingDesk, type DeskDecision } from "@/components/reading/reading-desk";
import { CONSENSUS } from "@/lib/agreement";
import { DECISION_WORD, type ReadingPaper } from "@/lib/reading";
import type {
  readingOverview,
  ReadingCriterion,
  reviewerAgreement,
  reviewSetFor,
} from "@/lib/services/reading/reading-service";

type Overview = NonNullable<Awaited<ReturnType<typeof readingOverview>>>;
type ReviewSet = NonNullable<Awaited<ReturnType<typeof reviewSetFor>>>;
type Agreement = Awaited<ReturnType<typeof reviewerAgreement>>;

interface Desk {
  study: string;
  title: string;
  hint: string;
  papers: ReadingPaper[];
  criteria: ReadingCriterion[];
  pairs?: Agreement["pairs"];
}

async function load<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Failed to load the papers");
  return body as T;
}

async function send(url: string, body: object): Promise<void> {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.error || "The decision was not saved. Try again.");
  }
}

/**
 * The reading desk in one of three modes: ?open=1, papers the tool left open;
 * ?set=...&as=..., one reviewer on their own; ?discuss=1&first=...&second=..., the
 * papers on which two reviewers differ.
 */
export default function ReadPapersPage() {
  const studyId = useParams().id as string;
  const query = useSearchParams();
  const queryClient = useQueryClient();
  const setId = query.get("set");
  const rater = query.get("as") ?? "";
  const [first, second] = [query.get("first") ?? "", query.get("second") ?? ""];
  const mode = setId ? "set" : query.get("discuss") ? "discuss" : "open";
  const base = `/api/studies/${studyId}`;
  // Loaded once per visit: the list must not change under the reader
  const [visit] = useState(() => Date.now());

  const { data, error } = useQuery<Desk>({
    queryKey: ["desk", studyId, mode, setId, rater, first, second, visit],
    staleTime: Infinity,
    queryFn: async () => {
      if (mode === "set") {
        const { set, criteria } = await load<{ set: ReviewSet; criteria: ReadingCriterion[] }>(
          `${base}/review-sets/${setId}?rater=${encodeURIComponent(rater)}`,
        );
        return {
          study: set.study,
          title: `${set.name}, read by ${rater}`,
          hint: "Decide on title and abstract alone, and without help from an AI or another reader. When in doubt, choose Uncertain.",
          papers: set.papers,
          criteria,
        };
      }
      const overview = await load<Overview>(`${base}/reading`);
      if (mode === "discuss") {
        const agreement = await load<Agreement>(
          `${base}/agreement?first=${encodeURIComponent(first)}&second=${encodeURIComponent(second)}`,
        );
        const pairs = agreement.pairs.filter((p) => p.letter === "D" || p.letter === "E");
        return {
          study: overview.study.title,
          title: `Papers on which ${first} and ${second} differ`,
          hint: "Talk about each paper and settle on one decision. It is kept as your consensus and goes before the decision rule.",
          papers: pairs.map((p) => ({
            id: p.sourceId,
            decision: p.consensus,
            reason: null,
            note: p.consensusNote,
          })),
          criteria: overview.criteria,
          pairs,
        };
      }
      return {
        study: overview.study.title,
        title: "Papers the tool left to you",
        hint: "Included and uncertain papers go on to the full text; excluded ones are out.",
        papers: overview.openIds.map((id) => ({ id, decision: null, reason: null, note: null })),
        criteria: overview.criteria,
      };
    },
  });

  const onDecide = async (paper: ReadingPaper, d: DeskDecision) => {
    if (mode === "open") {
      await send(`${base}/sources/${paper.id}/decision`, {
        decision: d.decision,
        reason: d.reason,
        note: d.note,
      });
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
    } else {
      await send(`${base}/reference-decisions`, {
        sourceId: paper.id,
        rater: mode === "set" ? rater : CONSENSUS,
        ...d,
      });
    }
    for (const key of ["reading", "agreement", "evaluation"]) {
      queryClient.invalidateQueries({ queryKey: [key, studyId] });
    }
  };

  const aside = (paper: ReadingPaper) => {
    const pair = data?.pairs?.find((p) => p.sourceId === paper.id);
    if (!pair) return null;
    return (
      <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
        {[
          { who: first, decision: pair.first, reason: pair.firstReason, note: pair.firstNote },
          { who: second, decision: pair.second, reason: pair.secondReason, note: pair.secondNote },
        ].map((p) => (
          <p key={p.who}>
            <span className="font-medium">{p.who}</span>: {DECISION_WORD[p.decision]}
            {p.reason && ` (${p.reason})`}
            {p.note && <span className="block text-muted-foreground">{p.note}</span>}
          </p>
        ))}
      </div>
    );
  };

  return (
    <StudyLayout studyId={studyId} studyTitle={data?.study ?? "Read papers"}>
      <div className="container mx-auto space-y-5 px-4 py-6">
        <div>
          <Link
            href={`/studies/${studyId}/read`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Read papers
          </Link>
          <h1 className="mt-1 text-xl font-bold">{data?.title ?? "Read papers"}</h1>
          {data && <p className="max-w-3xl text-sm text-muted-foreground">{data.hint}</p>}
        </div>
        {error ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <ReadingDesk
            studyId={studyId}
            papers={data.papers}
            startWith={query.get("paper")}
            criteria={data.criteria}
            showTool={mode === "open"}
            onDecide={onDecide}
            aside={mode === "discuss" ? aside : undefined}
            finished={
              <div className="flex flex-col items-center gap-3 rounded-lg border py-12 text-center">
                <CheckCircle2 className="h-10 w-10 text-green-600" />
                <p className="text-lg font-medium">
                  {data.papers.length === 0
                    ? "No papers to read here"
                    : `All ${data.papers.length} papers have a decision`}
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  Everything is saved. With Back you can go through your decisions again and change
                  them.
                </p>
                <Button asChild>
                  <Link href={`/studies/${studyId}/read`}>Done</Link>
                </Button>
              </div>
            }
          />
        )}
      </div>
    </StudyLayout>
  );
}
