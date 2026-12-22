"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EstimateBody } from "@/components/screening/screening-estimate";
import { LiveRuns, liveRunsKey } from "@/components/screening/live-run";
import { DEPTHS, type DepthId } from "@/lib/classification";
import { getJson, sendJson } from "@/lib/client";
import type { ClassificationOverview } from "@/lib/services/classification/overview";
import type { RunOptions } from "@/lib/services/classification/run";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";
import { cn } from "@/lib/utils";

interface Option<T extends string> {
  id: T;
  label: string;
  text: string;
}

/** One question with a few answers, each explained. */
function Choices<T extends string>({
  title,
  options,
  value,
  onChange,
}: {
  title: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 text-sm font-medium">{title}</legend>
      {options.map((o) => (
        <label
          key={o.id}
          className={cn(
            "flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/60",
            value === o.id && "border-primary bg-primary/5",
          )}
        >
          <input
            type="radio"
            name={title}
            checked={value === o.id}
            onChange={() => onChange(o.id)}
            className="mt-0.5 h-4 w-4 accent-primary"
          />
          <span>
            <span className="font-medium">{o.label}</span>
            <span className="block text-[13px] text-muted-foreground">{o.text}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const count = (n: number) => `${n} ${n === 1 ? "paper" : "papers"}`;

/** Starts a classification: which papers, how deep, by whom, and what it should cost. */
export function RunPanel({
  studyId,
  overview,
}: {
  studyId: string;
  overview: ClassificationOverview;
}) {
  const queryClient = useQueryClient();
  const { groups, config, running, facets } = overview;
  const [papers, setPapers] = useState<RunOptions["papers"]>(
    groups.included.papers > 0 || groups.kept.papers === 0 ? "included" : "kept",
  );
  const [redo, setRedo] = useState<RunOptions["redo"]>("missing");
  const [depth, setDepth] = useState<DepthId>("adaptive");
  const [voting, setVoting] = useState(false);
  const [starting, setStarting] = useState(false);
  const options = { papers, redo, depth, voting };

  const answerable = facets.filter((f) => f.concepts || f.categories.length > 0);
  const inScope = [groups.included, ...(papers === "kept" ? [groups.kept] : [])];
  const sum = (key: "papers" | "missing" | "outdated") =>
    inScope.reduce((total, g) => total + g[key], 0);

  const estimate = useQuery({
    // The counts are part of the key: a run or a change of the scheme makes another estimate
    queryKey: ["classification-estimate", studyId, options, groups, answerable.length],
    queryFn: () =>
      sendJson<{ papers: number; estimate: ScreeningEstimate | null }>(
        "POST",
        `/api/studies/${studyId}/classification/estimate`,
        options,
      ),
    enabled: answerable.length > 0 && sum("papers") > 0 && !running,
    retry: false,
    meta: { shown: true },
  });
  const planned = estimate.data?.papers ?? 0;

  const start = async () => {
    setStarting(true);
    try {
      await sendJson("POST", `/api/studies/${studyId}/classification`, options);
      await queryClient.invalidateQueries({ queryKey: liveRunsKey(studyId) });
      queryClient.invalidateQueries({ queryKey: ["classification", studyId] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The classification could not be started");
    } finally {
      setStarting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Classify the papers</CardTitle>
        <CardDescription>
          The models place each paper on the facets and quote the words they go by. What rests on no
          words of the paper, stays open, or divides the models comes to you.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <LiveRuns studyId={studyId} kinds={["classification"]} />
        {answerable.length === 0 ? (
          <p className="text-sm text-muted-foreground">Set up the scheme first.</p>
        ) : groups.included.papers + groups.kept.papers === 0 ? (
          <p className="text-sm text-muted-foreground">No paper has passed the screening yet.</p>
        ) : (
          !running && (
            <div className="grid gap-6 lg:grid-cols-[1fr_1fr_20rem]">
              <div className="space-y-5">
                <Choices
                  title="Which papers"
                  value={papers}
                  onChange={setPapers}
                  options={[
                    {
                      id: "included",
                      label: `Included papers (${groups.included.papers})`,
                      text: "Those that are part of the study.",
                    },
                    {
                      id: "kept",
                      label: `Also papers kept on title and abstract (${groups.kept.papers})`,
                      text: "To try the scheme out before the full texts are read. They stay kept, not included.",
                    },
                  ]}
                />
                <Choices
                  title="What to ask"
                  value={redo}
                  onChange={setRedo}
                  options={[
                    {
                      id: "missing",
                      label: "What has no answer yet",
                      text: `${count(sum("missing"))} with at least one facet open.`,
                    },
                    {
                      id: "outdated",
                      label: "Also what was asked in other words",
                      text: `The scheme has changed since; ${count(sum("outdated"))} concerned.`,
                    },
                    {
                      id: "all",
                      label: "Everything again",
                      text: "Answers that a person set or confirmed stay in any case.",
                    },
                  ]}
                />
              </div>
              <div className="space-y-5">
                <Choices
                  title="How deep to read"
                  value={depth}
                  onChange={setDepth}
                  options={DEPTHS.map((d) => ({ ...d }))}
                />
                <Choices
                  title="Who answers"
                  value={voting ? "vote" : "one"}
                  onChange={(v) => setVoting(v === "vote")}
                  options={[
                    {
                      id: "one",
                      label: "One model",
                      text: config?.models.map((m) => m.model).join(", ") || "None is configured.",
                    },
                    ...(config && config.votingModels.length > 1
                      ? [
                          {
                            id: "vote" as const,
                            label: `${config.votingModels.length} models vote`,
                            text: `${config.votingModels.map((m) => m.model).join(", ")}. More than half decide; where they differ, you do.`,
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
              <div className="space-y-4">
                <p className="text-sm font-medium" data-testid="planned-papers">
                  {estimate.isLoading
                    ? "Counting the papers"
                    : planned > 0
                      ? `This run takes ${count(planned)}`
                      : (estimate.error?.message ?? "Nothing to ask with these options")}
                </p>
                {planned > 0 && estimate.data?.estimate && (
                  <EstimateBody
                    query={
                      {
                        isLoading: false,
                        error: null,
                        data: estimate.data.estimate,
                      } as Parameters<typeof EstimateBody>[0]["query"]
                    }
                  />
                )}
                <Button className="w-full" disabled={planned === 0 || starting} onClick={start}>
                  {starting ? "Starting" : `Classify ${count(planned)}`}
                </Button>
              </div>
            </div>
          )
        )}
      </CardContent>
    </Card>
  );
}

export const classificationKey = (studyId: string) => ["classification", studyId];
export const loadClassification = (studyId: string) =>
  getJson<ClassificationOverview>(`/api/studies/${studyId}/classification`);
