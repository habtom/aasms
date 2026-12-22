"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenCheck, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { StudyLayout } from "@/components/layout/study-layout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { TwoReviewers } from "@/components/reading/two-reviewers";
import { readerName, setReaderName, subscribeReaderName } from "@/lib/reader-name";
import type { readingOverview } from "@/lib/services/reading/reading-service";

type Overview = NonNullable<Awaited<ReturnType<typeof readingOverview>>> & { me: string | null };

/**
 * Reading titles and abstracts by hand: the papers the tool left open, and sets that
 * reviewers decide on their own, compared afterwards.
 */
export default function ReadPage() {
  const studyId = useParams().id as string;
  const router = useRouter();
  const queryClient = useQueryClient();
  const stored = useSyncExternalStore(subscribeReaderName, readerName, () => "");
  const [typed, setTyped] = useState<string | null>(null);
  const [sample, setSample] = useState("50");

  const { data, isLoading, error } = useQuery<Overview>({
    queryKey: ["reading", studyId],
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/reading`);
      if (!res.ok) throw new Error("Failed to load the papers to read");
      return res.json();
    },
  });
  const name = (typed ?? (stored || data?.me || "")).trim();

  const create = useMutation({
    mutationFn: async (size: number | null) => {
      const res = await fetch(`/api/studies/${studyId}/review-sets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ size }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to make the set");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["reading", studyId] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (setId: string) => {
      const res = await fetch(`/api/studies/${studyId}/review-sets/${setId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to remove the set");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["reading", studyId] }),
    onError: (e: Error) => toast.error(e.message),
  });

  const read = (setId: string) => {
    setReaderName(name);
    router.push(`/studies/${studyId}/read/papers?set=${setId}&as=${encodeURIComponent(name)}`);
  };

  return (
    <StudyLayout
      studyId={studyId}
      studyTitle={data?.study.title ?? "Read papers"}
      studyStatus={data?.study.status}
    >
      <div className="container mx-auto space-y-6 px-4 py-6">
        <div>
          <h1 className="text-2xl font-bold">Read papers</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Titles and abstracts, one paper at a time, decided with one key each. Every decision is
            saved at once, so you can stop and go on whenever you like.
          </p>
        </div>

        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : error || !data ? (
          <p className="text-sm text-red-700">{error?.message ?? "Nothing to show"}</p>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Left to you by the tool</CardTitle>
                <CardDescription className="max-w-3xl">
                  Papers on which at least one criterion stayed open. You see what each model said
                  and the words it quoted. Included and uncertain papers go on to the full text.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-4">
                <span className="text-2xl font-semibold tabular-nums">{data.openIds.length}</span>
                {data.openIds.length > 0 ? (
                  <Button asChild>
                    <Link href={`/studies/${studyId}/read/papers?open=1`}>
                      <BookOpenCheck className="mr-1 h-4 w-4" />
                      Read them
                    </Link>
                  </Button>
                ) : (
                  <span className="text-sm text-muted-foreground">None waiting.</span>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Reviewers, each on their own</CardTitle>
                <CardDescription className="max-w-3xl">
                  For a second reviewer, a pilot of the criteria, or a sample that measures the
                  tool. Everyone reads the same papers in the same random order and sees neither the
                  tool&apos;s verdicts nor anyone else&apos;s decisions. The decisions change
                  nothing on the papers until you apply a decision rule below.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="max-w-xs space-y-1">
                  <Label htmlFor="reader-name">Your name</Label>
                  <Input
                    id="reader-name"
                    placeholder="e.g. Habtom"
                    value={typed ?? (stored || data.me || "")}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                </div>

                {data.sets.length > 0 && (
                  <ul className="divide-y rounded-lg border">
                    {data.sets.map((set) => {
                      const mine = set.progress.find((p) => p.rater === name)?.done ?? 0;
                      return (
                        <li key={set.id} className="flex flex-wrap items-center gap-4 p-4">
                          <div className="min-w-52 flex-1">
                            <p className="font-medium">{set.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {set.size} of {set.population} papers, seed {set.seed}
                            </p>
                          </div>
                          <div className="min-w-56 flex-1 space-y-1.5">
                            {set.progress.length === 0 && (
                              <p className="text-sm text-muted-foreground">Nobody has started.</p>
                            )}
                            {set.progress.map((p) => (
                              <div key={p.rater} className="flex items-center gap-2 text-sm">
                                <span className="w-24 truncate">{p.rater}</span>
                                <Progress value={(p.done / set.size) * 100} className="h-1.5" />
                                <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                                  {p.done} of {set.size}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="flex gap-1">
                            <Button size="sm" disabled={!name} onClick={() => read(set.id)}>
                              {mine === 0 ? "Start" : mine < set.size ? "Go on" : "Look again"}
                              {name && ` as ${name}`}
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-muted-foreground"
                              aria-label={`Remove the set ${set.name}`}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Remove the set "${set.name}"? The decisions people made stay.`,
                                  )
                                )
                                  remove.mutate(set.id);
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {!name && data.sets.length > 0 && (
                  <p className="text-sm text-muted-foreground">Enter your name to start reading.</p>
                )}

                <div className="flex flex-wrap items-end gap-3">
                  <Button
                    variant="outline"
                    disabled={create.isPending || data.papers === 0}
                    onClick={() => create.mutate(null)}
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    Set of all {data.papers} papers
                  </Button>
                  <div className="flex items-end gap-2">
                    <div className="w-24 space-y-1">
                      <Label htmlFor="sample-size" className="text-xs">
                        Papers
                      </Label>
                      <Input
                        id="sample-size"
                        type="number"
                        min={1}
                        max={data.papers}
                        value={sample}
                        onChange={(e) => setSample(e.target.value)}
                      />
                    </div>
                    <Button
                      variant="outline"
                      disabled={create.isPending || !(Number(sample) >= 1) || data.papers === 0}
                      onClick={() => create.mutate(Math.floor(Number(sample)))}
                    >
                      <Plus className="mr-1 h-4 w-4" />
                      Random sample
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <TwoReviewers studyId={studyId} raters={data.raters} />
          </>
        )}
      </div>
    </StudyLayout>
  );
}
