"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Upload } from "lucide-react";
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
import type { Rate, ScreeningEvaluation as Evaluation } from "@/lib/evaluation";

interface EvaluationResponse {
  raters: { rater: string; count: number }[];
  rater: string | null;
  evaluation: Evaluation | null;
  misses: {
    sourceId: string;
    title: string;
    doi: string | null;
    criteria: { type: "inclusion" | "exclusion"; criterion: string; reasoning: string }[];
  }[];
}

interface UploadReport {
  rater: string;
  saved: number;
  unmatchedCount: number;
  unmatched: string[];
  ambiguous: string[];
  unrecognized: { row: number; value: string }[];
  repeated: number;
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

function RateLine({ rate, of }: { rate: Rate | null; of: string }) {
  if (!rate) return <span className="text-muted-foreground">no papers</span>;
  return (
    <span>
      <span className="text-xl font-semibold tabular-nums">{pct(rate.value)}</span>{" "}
      <span className="text-sm text-muted-foreground">
        {rate.count} of {rate.total} {of} (95% CI {pct(rate.low)} to {pct(rate.high)})
      </span>
    </span>
  );
}

/**
 * The screening measured against one person's own decisions on the same papers:
 * recall, the share of the person's exclusions the tool passed on, precision and
 * kappa, and every paper the person kept that the tool excluded.
 */
export function ScreeningEvaluation({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const [rater, setRater] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<UploadReport | null>(null);

  const { data, isLoading } = useQuery<EvaluationResponse>({
    queryKey: ["evaluation", studyId, rater],
    queryFn: async () => {
      const query = rater ? `?rater=${encodeURIComponent(rater)}` : "";
      const res = await fetch(`/api/studies/${studyId}/evaluation${query}`);
      if (!res.ok) throw new Error("Failed to load the evaluation");
      return res.json();
    },
  });

  const upload = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("file", file as File);
      form.append("rater", name);
      const res = await fetch(`/api/studies/${studyId}/reference-decisions`, {
        method: "POST",
        body: form,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Upload failed");
      return body as UploadReport;
    },
    onSuccess: (result) => {
      setReport(result);
      setRater(result.rater);
      queryClient.invalidateQueries({ queryKey: ["evaluation", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const remove = useMutation({
    mutationFn: async (who: string) => {
      const res = await fetch(
        `/api/studies/${studyId}/reference-decisions?rater=${encodeURIComponent(who)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("Failed to remove the decisions");
    },
    onSuccess: () => {
      setRater(null);
      setReport(null);
      queryClient.invalidateQueries({ queryKey: ["evaluation", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const evaluation = data?.evaluation;
  const current = data?.rater;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Compared with a person&apos;s decisions</h2>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Upload one person&apos;s own title and abstract decisions on the papers of this study,
          made without the tool. They are never used for screening; they only measure it. A paper
          the tool sent to review counts as passed on, because a person reads it.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="reference-file">Decisions (CSV)</Label>
          <Input
            id="reference-file"
            type="file"
            accept=".csv,.txt"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="reference-rater">Whose decisions</Label>
          <Input
            id="reference-rater"
            placeholder="e.g. Marc"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button disabled={!file || upload.isPending} onClick={() => upload.mutate()}>
          {upload.isPending ? (
            <Loader2 className="h-4 w-4 mr-1 animate-spin" />
          ) : (
            <Upload className="h-4 w-4 mr-1" />
          )}
          Upload
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          A CSV with a DOI or Title column and a Decision column: include or exclude (kept, yes and
          1 work too). Comma or semicolon separated. Papers are found by DOI, otherwise by title. A
          new upload under the same name replaces the earlier one.
        </p>
      </div>

      {report && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-sm space-y-1 dark:border-blue-900 dark:bg-blue-950/30">
          <p>
            Saved {report.saved} decisions of {report.rater}.
            {report.repeated > 0 && ` ${report.repeated} rows repeated a paper and were skipped.`}
          </p>
          {report.unmatchedCount > 0 && (
            <p>
              {report.unmatchedCount} rows found no paper in this study:{" "}
              {report.unmatched.slice(0, 10).join("; ")}
              {report.unmatchedCount > 10 && " ..."}
            </p>
          )}
          {report.ambiguous.length > 0 && (
            <p>
              {report.ambiguous.length} rows fit several papers of the same title and have no DOI:{" "}
              {report.ambiguous.join("; ")}
            </p>
          )}
          {report.unrecognized.length > 0 && (
            <p>
              {report.unrecognized.length} rows have a decision that is neither include nor exclude:{" "}
              {report.unrecognized
                .slice(0, 10)
                .map((u) => `row ${u.row} (${u.value || "empty"})`)
                .join(", ")}
            </p>
          )}
        </div>
      )}

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !data || !current || !evaluation ? (
        <p className="text-sm text-muted-foreground">No decisions uploaded yet.</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            {data.raters.length > 1 ? (
              <Select value={current} onValueChange={setRater}>
                <SelectTrigger className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.raters.map((r) => (
                    <SelectItem key={r.rater} value={r.rater}>
                      {r.rater} ({r.count} papers)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="text-sm">
                Against <strong>{current}</strong> ({data.raters[0].count} papers)
              </span>
            )}
            <Button variant="outline" size="sm" asChild>
              <a
                href={`/api/studies/${studyId}/evaluation?rater=${encodeURIComponent(current)}&download=1`}
              >
                <Download className="h-4 w-4 mr-1" />
                Per paper (CSV)
              </a>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Remove the decisions of ${current}?`)) remove.mutate(current);
              }}
            >
              Remove these decisions
            </Button>
          </div>

          <p className="text-sm">
            {evaluation.compared} papers compared
            {evaluation.notScreened > 0 &&
              `; ${evaluation.notScreened} with a decision of ${current} were not screened by the tool and are left out`}
            .
          </p>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Recall</p>
              <RateLine rate={evaluation.recall} of={`papers ${current} kept were passed on`} />
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">{current}&apos;s exclusions passed on anyway</p>
              <RateLine rate={evaluation.passedOnOfExcluded} of="exclusions (extra reading)" />
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Precision</p>
              <RateLine
                rate={evaluation.precision}
                of={`papers passed on were kept by ${current}`}
              />
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Agreement and Cohen&apos;s kappa</p>
              {evaluation.kappa ? (
                <p>
                  <span className="text-xl font-semibold tabular-nums">
                    {evaluation.kappa.value.toFixed(2)}
                  </span>{" "}
                  <span className="text-sm text-muted-foreground">
                    (95% CI {evaluation.kappa.low.toFixed(2)} to {evaluation.kappa.high.toFixed(2)}
                    ), agreement {evaluation.agreement ? pct(evaluation.agreement.value) : "n/a"},
                    passed on or excluded
                  </span>
                </p>
              ) : (
                <span className="text-sm text-muted-foreground">
                  Not defined: everyone said the same
                </span>
              )}
            </div>
          </div>

          <Table className="max-w-xl">
            <TableHeader>
              <TableRow>
                <TableHead>{current}</TableHead>
                <TableHead className="text-right">Tool kept</TableHead>
                <TableHead className="text-right">To review</TableHead>
                <TableHead className="text-right">Tool excluded</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(["INCLUDE", "EXCLUDE"] as const).map((human) => (
                <TableRow key={human}>
                  <TableCell>{human === "INCLUDE" ? "Kept" : "Excluded"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {evaluation.table[human].INCLUDE}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {evaluation.table[human].REVIEW}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {evaluation.table[human].EXCLUDE}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="space-y-2">
            <h3 className="font-medium">
              Kept by {current}, excluded by the tool ({data.misses.length})
            </h3>
            {data.misses.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="space-y-3">
                {data.misses.map((miss) => (
                  <li key={miss.sourceId} className="text-sm">
                    <Link
                      href={`/studies/${studyId}/sources/${miss.sourceId}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {miss.title}
                    </Link>
                    <ul className="mt-1 ml-4 list-disc text-muted-foreground">
                      {miss.criteria.map((c, i) => (
                        <li key={i}>
                          {c.type === "inclusion" ? "Not met: " : "Met: "}
                          {c.criterion}
                          {c.reasoning && ` (${c.reasoning})`}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
