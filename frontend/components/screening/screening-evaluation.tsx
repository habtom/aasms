"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Loader2, Upload } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { DifferenceList } from "@/components/screening/difference-list";
import { kappaFigure } from "@/lib/agreement";
import { getJson, RequestError, sendForm, sendJson } from "@/lib/client";
import { HUMAN_DECISIONS, type HumanDecision, type Rate } from "@/lib/evaluation";
import type { ModelAlone } from "@/lib/model-comparison";
import type { EvaluationData, RunComparison } from "@/lib/services/screening/evaluation-service";
import { cn } from "@/lib/utils";

interface UploadReport {
  rater: string;
  saved: number;
  unmatchedCount: number;
  unmatched: string[];
  ambiguous: string[];
  unrecognized: { row: number; value: string }[];
  repeated: number;
}

const HUMAN_LABEL: Record<HumanDecision, string> = {
  INCLUDE: "Included",
  UNCERTAIN: "Uncertain",
  EXCLUDE: "Excluded",
};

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

const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const RUN_KIND: Record<string, string> = {
  import: "import",
  resume: "resumed",
  again: "screened again",
  single: "one paper",
};

const share = (rate: Rate | null) => (rate ? `${rate.count} of ${rate.total}` : "n/a");

/** The same figures for every run on record, so that wordings can be compared. */
function RunTable({
  runs,
  chosen,
  onChoose,
}: {
  runs: RunComparison[];
  chosen: string | null;
  onChoose: (id: string | null) => void;
}) {
  if (runs.length < 2) return null;
  return (
    <div className="space-y-2">
      <h3 className="font-medium">By run</h3>
      <Table className="max-w-4xl">
        <TableHeader>
          <TableRow>
            <TableHead>Run</TableHead>
            <TableHead className="text-right">Wording</TableHead>
            <TableHead className="text-right">Papers</TableHead>
            <TableHead className="text-right">Recall</TableHead>
            <TableHead className="text-right">Exclusions passed on</TableHead>
            <TableHead className="text-right">Kappa</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((run) => (
            <TableRow key={run.id} className={cn(chosen === run.id && "bg-muted/60")}>
              <TableCell className="whitespace-nowrap">
                {dateTime.format(new Date(run.startedAt))}
                <span className="text-muted-foreground">
                  {" "}
                  ({RUN_KIND[run.trigger] ?? run.trigger}
                  {run.parts.length > 1 && `, in ${run.parts.length} parts`})
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{run.wording}</TableCell>
              <TableCell className="text-right tabular-nums">{run.evaluation.compared}</TableCell>
              <TableCell className="text-right tabular-nums">
                {share(run.evaluation.recall)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {share(run.evaluation.passedOnOfExcluded)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {run.evaluation.kappa ? kappaFigure(run.evaluation.kappa.value) : "n/a"}
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7"
                  onClick={() => onChoose(chosen === run.id ? null : run.id)}
                >
                  {chosen === run.id ? "Show the current verdicts" : "Show this run"}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="max-w-3xl text-xs text-muted-foreground">
        Wording counts the versions of the criteria this study has used: 1 is the first. The models
        and prompts of each run are in the list of runs above.
      </p>
    </div>
  );
}

/** What each model alone would have decided, next to what their vote decided. */
export function ModelTable({ vote, models }: { vote: EvaluationData["evaluation"]; models: ModelAlone[] }) {
  if (!vote || models.length === 0) return null;
  const figures = (e: NonNullable<typeof vote>) => (
    <>
      <TableCell className="text-right tabular-nums">{share(e.recall)}</TableCell>
      <TableCell className="text-right tabular-nums">{share(e.passedOnOfExcluded)}</TableCell>
      <TableCell className="text-right tabular-nums">
        {e.kappa ? kappaFigure(e.kappa.value) : "n/a"}
      </TableCell>
    </>
  );
  return (
    <div className="space-y-2">
      <h3 className="font-medium">By model</h3>
      <Table className="max-w-5xl">
        <TableHeader>
          <TableRow>
            <TableHead>Who decides</TableHead>
            <TableHead className="text-right">Recall</TableHead>
            <TableHead className="text-right">Exclusions passed on</TableHead>
            <TableHead className="text-right">Kappa</TableHead>
            <TableHead className="text-right">Against the vote</TableHead>
            <TableHead className="text-right">Unclear</TableHead>
            <TableHead className="text-right">Failed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="font-medium">
            <TableCell>The vote of all</TableCell>
            {figures(vote)}
            <TableCell colSpan={3} />
          </TableRow>
          {models.map((m) => (
            <TableRow key={`${m.provider}-${m.model}`}>
              <TableCell className="font-mono text-xs">{m.model} alone</TableCell>
              {figures(m.evaluation)}
              <TableCell className="text-right tabular-nums">
                {m.against} of {m.compared}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {m.unclear} of {m.votes}
              </TableCell>
              <TableCell className={cn("text-right tabular-nums", m.failed && "text-amber-700")}>
                {m.failed} of {m.votes}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="max-w-3xl text-xs text-muted-foreground">
        What the same rule would have decided with the votes of one model only; no model was asked
        again. Against the vote: criteria that the vote decided and the model answered the other
        way. A paper with a failed or unclear vote of the model goes to review, unless another
        criterion excludes it.
      </p>
    </div>
  );
}

/**
 * The screening measured against one person's own decisions on the same papers:
 * recall, the share of the person's exclusions the tool passed on, precision and
 * kappa, by run, and every paper on which the two differ, to read again.
 */
export function ScreeningEvaluation({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const [rater, setRater] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<UploadReport | null>(null);

  const { data } = useQuery({
    queryKey: ["evaluation", studyId, rater, runId],
    placeholderData: (previous: EvaluationData | undefined) => previous,
    queryFn: () => {
      const query = new URLSearchParams();
      if (rater) query.set("rater", rater);
      if (runId) query.set("run", runId);
      return getJson<EvaluationData>(`/api/studies/${studyId}/evaluation?${query}`);
    },
  });

  // Decisions made in the app are not overwritten by a file without asking
  const [overwrite, setOverwrite] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const upload = useMutation({
    mutationFn: async (replace: boolean) => {
      const form = new FormData();
      form.append("file", file as File);
      form.append("rater", name);
      if (replace) form.append("replace", "true");
      try {
        return await sendForm<UploadReport>(`/api/studies/${studyId}/reference-decisions`, form);
      } catch (e) {
        if (!(e instanceof RequestError && e.status === 409 && e.details.inApp)) throw e;
        setOverwrite(e.message);
        return null;
      }
    },
    onSuccess: (result) => {
      if (!result) return;
      setReport(result);
      setRater(result.rater);
      queryClient.invalidateQueries({ queryKey: ["evaluation", studyId] });
    },
  });

  const remove = useMutation({
    mutationFn: (who: string) =>
      sendJson(
        "DELETE",
        `/api/studies/${studyId}/reference-decisions?rater=${encodeURIComponent(who)}`,
      ),
    onSuccess: () => {
      setRater(null);
      setReport(null);
      queryClient.invalidateQueries({ queryKey: ["evaluation", studyId] });
    },
  });

  const evaluation = data?.evaluation;
  const current = data?.rater;
  const link = (what: "download" | "report") => {
    const query = new URLSearchParams({ rater: current ?? "", [what]: "1" });
    if (runId) query.set("run", runId);
    return `/api/studies/${studyId}/evaluation?${query}`;
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Compared with a person&apos;s decisions</h2>
        <p className="text-sm text-muted-foreground max-w-3xl">
          One person&apos;s own title and abstract decisions on the papers of this study, made
          without the tool: uploaded here, or made in the app under Read papers. They are never used
          for screening; they only measure it. A paper counts as passed on when the tool keeps it or
          leaves it for review, and when the person includes it or is uncertain: someone then reads
          it.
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
        <Button disabled={!file || upload.isPending} onClick={() => upload.mutate(false)}>
          {upload.isPending ? (
            <Loader2 className="h-4 w-4 mr-1 animate-spin" />
          ) : (
            <Upload className="h-4 w-4 mr-1" />
          )}
          Upload
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          A CSV with a DOI or Title column and a Decision column: include, exclude or uncertain
          (kept, yes, 1 and unclear work too). Reason and Note columns are read if they are there.
          Comma or semicolon separated. Papers are found by DOI, otherwise by title. A new upload
          under the same name replaces the earlier one; what you noted about differences stays.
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
              {report.unrecognized.length} rows have a decision that is not include, exclude or
              uncertain:{" "}
              {report.unrecognized
                .slice(0, 10)
                .map((u) => `row ${u.row} (${u.value || "empty"})`)
                .join(", ")}
            </p>
          )}
        </div>
      )}

      <AlertDialog open={overwrite !== null} onOpenChange={(open) => !open && setOverwrite(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the decisions made in the app?</AlertDialogTitle>
            <AlertDialogDescription>
              {overwrite} To keep both, cancel and upload the file under another name.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => upload.mutate(true)}>Replace</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the decisions of {current}?</AlertDialogTitle>
            <AlertDialogDescription>
              All of {current}&apos;s decisions in this study go, whether uploaded or made in the
              app, and with them what was noted about differences. This cannot be undone; download
              &quot;Per paper (CSV)&quot; first to keep a copy.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => current && remove.mutate(current)}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {!data ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !current || !evaluation ? (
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
              <a href={link("download")}>
                <Download className="h-4 w-4 mr-1" />
                Per paper (CSV)
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={link("report")} title="Set-up, criteria, figures and differences as a text">
                <FileText className="h-4 w-4 mr-1" />
                Report for the protocol
              </a>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => setRemoving(true)}
            >
              Remove these decisions
            </Button>
          </div>

          {data.runId && (
            <p className="text-sm font-medium">
              Showing the run of{" "}
              {dateTime.format(new Date(data.runs.find((r) => r.id === data.runId)!.startedAt))},
              not the papers&apos; current verdicts.{" "}
              <button className="underline underline-offset-2" onClick={() => setRunId(null)}>
                Show the current ones
              </button>
            </p>
          )}

          <p className="text-sm">
            {evaluation.compared} papers compared
            {evaluation.notScreened > 0 &&
              `; ${evaluation.notScreened} with a decision of ${current} were not screened by the tool and are left out`}
            .
          </p>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Recall</p>
              <RateLine rate={evaluation.recall} of={`papers ${current} passed on`} />
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">{current}&apos;s exclusions passed on anyway</p>
              <RateLine rate={evaluation.passedOnOfExcluded} of="exclusions (extra reading)" />
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Precision</p>
              <RateLine
                rate={evaluation.precision}
                of={`papers the tool passed on were passed on by ${current}`}
              />
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Agreement and Cohen&apos;s kappa</p>
              {evaluation.kappa ? (
                <p>
                  <span className="text-xl font-semibold tabular-nums">
                    {kappaFigure(evaluation.kappa.value)}
                  </span>{" "}
                  <span className="text-sm text-muted-foreground">
                    (95% CI {kappaFigure(evaluation.kappa.low)} to {kappaFigure(evaluation.kappa.high)}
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
              {HUMAN_DECISIONS.filter(
                (human) =>
                  human !== "UNCERTAIN" ||
                  Object.values(evaluation.table.UNCERTAIN).some((n) => n > 0),
              ).map((human) => (
                <TableRow key={human}>
                  <TableCell>{HUMAN_LABEL[human]}</TableCell>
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

          <ModelTable vote={evaluation} models={data.models} />

          <RunTable runs={data.runs} chosen={runId} onChoose={setRunId} />

          <DifferenceList
            // A new list for another person or run: the open rows and notes belong to it
            key={`${current}-${data.runId}`}
            studyId={studyId}
            rater={current}
            runId={data.runId}
            differences={data.differences}
          />
        </div>
      )}
    </section>
  );
}
