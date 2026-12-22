"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getJson, sendJson } from "@/lib/client";
import type { RQAnswer, StoredAnswers } from "@/lib/services/paper/rq-answers";
import { Nothing } from "../shared/counted";

/** A draft's text with its papers as links. */
function Cited({ text, answer, studyId }: { text: string; answer: RQAnswer; studyId: string }) {
  return text.split(/(\bP\d+\b)/).map((part, i) => {
    const id = answer.papers[part];
    return id ? (
      <Link
        key={i}
        href={`/studies/${studyId}/sources/${id}`}
        target="_blank"
        className="font-medium text-primary underline-offset-2 hover:underline"
      >
        {part}
      </Link>
    ) : (
      <span key={i}>{part}</span>
    );
  });
}

const asText = (a: RQAnswer) =>
  [
    a.question,
    "",
    a.answer,
    "",
    ...a.findings.map((f) => `- ${f}`),
    "",
    ...a.limits.map((l) => `- ${l}`),
  ]
    .join("\n")
    .trim();

function Answer({
  answer,
  number,
  studyId,
}: {
  answer: RQAnswer;
  number: number;
  studyId: string;
}) {
  const cited = (text: string) => <Cited text={text} answer={answer} studyId={studyId} />;
  const doubts = [
    answer.unknownNumbers.length > 0 &&
      `Not in the tables: ${answer.unknownNumbers.join(", ")}. Check ${answer.unknownNumbers.length === 1 ? "this number" : "these numbers"} or take ${answer.unknownNumbers.length === 1 ? "it" : "them"} out.`,
    answer.unknownPapers.length > 0 &&
      `Cited without a quote to rest on: ${answer.unknownPapers.join(", ")}.`,
    !answer.linked &&
      "No facet is linked to this question, so the draft had all of them. Link the ones that answer it on the Classification page.",
  ].filter(Boolean);
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <CardTitle className="text-base font-medium leading-snug">
            <span className="mr-2 text-muted-foreground">RQ{number}</span>
            {answer.question}
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              navigator.clipboard
                .writeText(asText(answer))
                .then(() => toast.success("Copied"))
                .catch(() => toast.error("The text could not be copied"))
            }
          >
            <Copy className="mr-1.5 h-4 w-4" />
            Copy
          </Button>
        </div>
        {answer.facets.length > 0 && (
          <CardDescription>Written from {answer.facets.join(", ")}</CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-4 text-sm leading-relaxed">
        {doubts.length > 0 && (
          <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              {doubts.map((d) => (
                <p key={d as string}>{d}</p>
              ))}
            </div>
          </div>
        )}
        <p className="max-w-prose">{cited(answer.answer)}</p>
        {answer.findings.length > 0 && (
          <ul className="max-w-prose list-disc space-y-1 pl-5">
            {answer.findings.map((f, i) => (
              <li key={i}>{cited(f)}</li>
            ))}
          </ul>
        )}
        {answer.limits.length > 0 && (
          <div className="max-w-prose">
            <h4 className="font-medium">What the numbers leave open</h4>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              {answer.limits.map((l, i) => (
                <li key={i}>{cited(l)}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Drafts of answers to the research questions, every number checked against the tables. */
export function RqAnswersTab({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["analysis", studyId, "answers"];
  const url = `/api/studies/${studyId}/rq-summaries`;
  const { data, error } = useQuery({
    queryKey,
    queryFn: () => getJson<StoredAnswers>(url),
    meta: { shown: true },
  });
  const draft = useMutation({
    mutationFn: () => sendJson<StoredAnswers>("POST", url),
    meta: { shown: true },
    onSuccess: (fresh) => queryClient.setQueryData(queryKey, fresh),
  });

  if (error && !data) return <p className="text-sm text-red-700">{error.message}</p>;
  if (!data) return <Skeleton className="h-80 w-full" />;
  if (!data.answers && data.questions === 0) {
    return <Nothing>Add research questions under Parameters first.</Nothing>;
  }
  if (!data.answers && !data.classified) {
    return (
      <Nothing>
        No classified sources yet. The answers are drafted from the numbers of the classification.
      </Nothing>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          A model puts the counts of the facets into words, as a draft to start from. Every number
          in it is looked up in the tables; what is not there is marked. P1, P2 and so on are the
          papers of the appendix table.
        </p>
        <Button onClick={() => draft.mutate()} disabled={draft.isPending || !data.classified}>
          {draft.isPending ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-1.5 h-4 w-4" />
          )}
          {draft.isPending ? "Drafting" : data.answers ? "Draft again" : "Draft the answers"}
        </Button>
      </div>
      {draft.error && <p className="text-sm text-red-700">{draft.error.message}</p>}
      {data.answers && data.outdated && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            The questions or the numbers have changed since these drafts were written. Draft them
            again before you use them.
          </p>
        </div>
      )}
      {data.answers?.map((answer, i) => (
        <Answer key={answer.questionId} answer={answer} number={i + 1} studyId={studyId} />
      ))}
      {data.answers && data.draftedAt && (
        <p className="text-xs text-muted-foreground">
          Drafted on{" "}
          {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(
            new Date(data.draftedAt),
          )}
        </p>
      )}
    </div>
  );
}
