"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmScreeningDialog } from "@/components/screening/screening-estimate";
import type { Rate } from "@/lib/evaluation";
import {
  DEFAULT_STABILITY_SAMPLE,
  MAX_STABILITY_SAMPLE,
  VERDICTS,
  type StabilityReport,
  type Verdict,
} from "@/lib/stability";

interface CheckInfo {
  id: string;
  createdAt: string;
  seed: number;
  sampleSize: number;
  passedOnPopulation: number;
  excludedPopulation: number;
  status: string;
  runId: string | null;
}

interface StabilityResponse {
  checks: CheckInfo[];
  check: (CheckInfo & { running: boolean }) | null;
  report: StabilityReport | null;
  notes: string[];
  toScreen: string[];
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

const VERDICT_LABEL: Record<Verdict, string> = {
  INCLUDE: "Kept",
  REVIEW: "To review",
  EXCLUDE: "Excluded",
};

function RateLine({ rate, of }: { rate: Rate | null; of: string }) {
  if (!rate) return <span className="text-muted-foreground">no papers yet</span>;
  return (
    <span>
      <span className="text-xl font-semibold tabular-nums">{pct(rate.value)}</span>{" "}
      <span className="text-sm text-muted-foreground">
        {rate.count} of {rate.total} {of} (95% CI {pct(rate.low)} to {pct(rate.high)})
      </span>
    </span>
  );
}

const share = (part: number, whole: number) =>
  whole > 0 ? `${part} of ${whole} (${pct(part / whole)})` : "none compared";

const date = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * The stability check: a random sample of screened papers screened once more with the
 * set-up of now, and how often the verdicts, the criteria and each model's votes
 * changed. The papers themselves are not changed.
 */
export function StabilityCheck({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [size, setSize] = useState(String(DEFAULT_STABILITY_SAMPLE));
  const [confirming, setConfirming] = useState(false);

  const { data, isLoading } = useQuery<StabilityResponse>({
    queryKey: ["stability", studyId, selected],
    queryFn: async () => {
      const query = selected ? `?check=${encodeURIComponent(selected)}` : "";
      const res = await fetch(`/api/studies/${studyId}/stability-checks${query}`);
      if (!res.ok) throw new Error("Failed to load the stability checks");
      return res.json();
    },
    refetchInterval: (query) => (query.state.data?.check?.running ? 3000 : false),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["stability", studyId] });

  const draw = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/stability-checks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ size: Number(size) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "The draw failed");
      return body as { id: string };
    },
    onSuccess: (check) => {
      setSelected(check.id);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const run = useMutation({
    mutationFn: async (checkId: string) => {
      const res = await fetch(`/api/studies/${studyId}/stability-checks/${checkId}/run`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "The screening did not start");
    },
    onSuccess: () => {
      refresh();
      queryClient.invalidateQueries({ queryKey: ["screening-runs", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const remove = useMutation({
    mutationFn: async (checkId: string) => {
      const res = await fetch(`/api/studies/${studyId}/stability-checks/${checkId}`, {
        method: "DELETE",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to remove the check");
    },
    onSuccess: () => {
      setSelected(null);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const check = data?.check;
  const report = data?.report;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Stability check: a sample screened twice</h2>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Language models do not always answer the same way. This check draws a random sample of the
          screened papers, half from those the screening passed on and half from those it excluded,
          screens them once more with the set-up of now, and compares the two results: verdicts,
          criteria and each model&apos;s votes. The papers, their status and their analysis stay as
          they are. Run it after the calibration, with the set-up of the main screening.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="stability-size">Papers in the sample</Label>
          <Input
            id="stability-size"
            type="number"
            min={2}
            max={MAX_STABILITY_SAMPLE}
            className="w-32"
            value={size}
            onChange={(e) => setSize(e.target.value)}
          />
        </div>
        <Button variant="outline" disabled={draw.isPending} onClick={() => draw.mutate()}>
          {draw.isPending ? (
            <Loader2 className="h-4 w-4 mr-1 animate-spin" />
          ) : (
            <Shuffle className="h-4 w-4 mr-1" />
          )}
          Draw a sample
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          The draw is seeded and recorded, like the exclusion check. Screening the sample costs what
          screening as many new papers costs; the cost and time are shown before it starts.
        </p>
      </div>

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !data || !check || !report ? (
        <p className="text-sm text-muted-foreground">No stability check yet.</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            {data.checks.length > 1 && (
              <Select value={check.id} onValueChange={setSelected}>
                <SelectTrigger className="w-72">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.checks.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {date(c.createdAt)}, {c.sampleSize} papers
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {data.toScreen.length > 0 && (
              <Button disabled={run.isPending} onClick={() => setConfirming(true)}>
                <Play className="h-4 w-4 mr-1" />
                {report.screened === 0
                  ? "Screen the sample again"
                  : `Screen the ${data.toScreen.length} left`}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={check.running || remove.isPending}
              onClick={() => {
                if (window.confirm("Remove this stability check and its second results?")) {
                  remove.mutate(check.id);
                }
              }}
            >
              Remove this check
            </Button>
          </div>

          <p className="text-sm">
            Drawn on {date(check.createdAt)} with seed {check.seed}: {report.drawn.passedOn} of the{" "}
            {check.passedOnPopulation} papers the screening passed on and {report.drawn.excluded} of
            the {check.excludedPopulation} it excluded.{" "}
            {check.running ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" /> Screening: {report.screened} of{" "}
                {report.sample} done.
              </span>
            ) : (
              `${report.screened} of ${report.sample} screened again${
                report.failed > 0 ? `, ${report.failed} failed` : ""
              }.`
            )}
          </p>

          {data.notes.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm space-y-1 dark:border-amber-900 dark:bg-amber-950/30">
              {data.notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
              <p>Changes may come from these differences, not from chance alone.</p>
            </div>
          )}

          {report.screened > 0 && (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-lg border p-4 space-y-1">
                  <p className="text-sm font-medium">Passed on again</p>
                  <RateLine
                    rate={report.passedOnAgain}
                    of="papers the screening passed on were passed on again"
                  />
                </div>
                <div className="rounded-lg border p-4 space-y-1">
                  <p className="text-sm font-medium">Excluded again</p>
                  <RateLine
                    rate={report.excludedAgain}
                    of="papers the screening excluded were excluded again"
                  />
                </div>
                <div className="rounded-lg border p-4 space-y-1">
                  <p className="text-sm font-medium">Same verdict in the sample</p>
                  <RateLine rate={report.sameVerdict} of="papers (kept, to review or excluded)" />
                </div>
                <div className="rounded-lg border p-4 space-y-1">
                  <p className="text-sm font-medium">Weighted to all screened papers</p>
                  {report.weightedAgreement === null ? (
                    <span className="text-sm text-muted-foreground">not enough papers yet</span>
                  ) : (
                    <p>
                      <span className="text-xl font-semibold tabular-nums">
                        {pct(report.weightedAgreement)}
                      </span>{" "}
                      <span className="text-sm text-muted-foreground">
                        agree on passed on or excluded; Cohen&apos;s kappa{" "}
                        {report.weightedKappa === null
                          ? "not defined"
                          : report.weightedKappa.toFixed(2)}
                        , each half of the sample weighted by its share of the papers
                      </span>
                    </p>
                  )}
                </div>
              </div>

              <Table className="max-w-xl">
                <TableHeader>
                  <TableRow>
                    <TableHead>First screening</TableHead>
                    {VERDICTS.map((v) => (
                      <TableHead key={v} className="text-right">
                        {VERDICT_LABEL[v]} again
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {VERDICTS.map((first) => (
                    <TableRow key={first}>
                      <TableCell>{VERDICT_LABEL[first]}</TableCell>
                      {VERDICTS.map((second) => (
                        <TableCell key={second} className="text-right tabular-nums">
                          {report.table[first][second]}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {report.criteria.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-medium">By criterion</h3>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Criterion</TableHead>
                        <TableHead className="text-right">Decided differently</TableHead>
                        <TableHead className="text-right">Undecided once</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.criteria.map((c) => (
                        <TableRow key={`${c.type}-${c.label}`}>
                          <TableCell>
                            <span className="font-medium mr-1">{c.label}</span>
                            {c.text}
                          </TableCell>
                          <TableCell className="text-right tabular-nums whitespace-nowrap">
                            {share(c.flipped, c.compared)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{c.undecided}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {report.models.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-medium">By model</h3>
                  <Table className="max-w-3xl">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Model</TableHead>
                        <TableHead className="text-right">Votes that changed</TableHead>
                        <TableHead className="text-right">A vote failed</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.models.map((m) => (
                        <TableRow key={`${m.provider}-${m.model}`}>
                          <TableCell className="font-mono text-xs">
                            {m.provider}: {m.model}
                          </TableCell>
                          <TableCell className="text-right tabular-nums whitespace-nowrap">
                            {share(m.flipped, m.compared)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{m.failed}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="font-medium">
                  Papers whose verdict changed ({report.changed.length})
                </h3>
                {report.changed.length === 0 ? (
                  <p className="text-sm text-muted-foreground">None.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {report.changed.map((p) => (
                      <li key={p.sourceId}>
                        <Link
                          href={`/studies/${studyId}/sources/${p.sourceId}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {p.title}
                        </Link>{" "}
                        <span className="text-muted-foreground">
                          {VERDICT_LABEL[p.first]}, then {VERDICT_LABEL[p.second].toLowerCase()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          <ConfirmScreeningDialog
            open={confirming}
            onOpenChange={setConfirming}
            studyId={studyId}
            stage="SCREENING"
            sourceIds={data.toScreen}
            title="Screen the sample again?"
            description={`${data.toScreen.length} papers are screened once more with the set-up of now. Their status and analysis do not change.`}
            onConfirm={() => {
              setConfirming(false);
              run.mutate(check.id);
            }}
          />
        </div>
      )}
    </section>
  );
}
