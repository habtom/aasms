"use client";

import { AlertTriangle, Download, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RunSetupMark } from "@/components/screening/fixed-setup";
import type { RunSetup } from "@/lib/fixed-setup";
import { cn } from "@/lib/utils";
import { failedVotesText, type FailedVotes } from "@/lib/votes";
import type { ScreeningEstimate } from "@/lib/services/screening/estimate";
import {
  formatMinutes,
  formatTokens,
  formatUsd,
  parseUsage,
  rerouted,
  usageCost,
  type ModelPrice,
} from "@/lib/services/screening/usage";

export interface RunRecord {
  id: string;
  stage: "SCREENING" | "FULL_TEXT";
  trigger: string;
  startedByName?: string | null;
  status: "RUNNING" | "FINISHED" | "STOPPED";
  startedAt: string;
  finishedAt: string | null;
  endRecorded: boolean;
  paperCount: number;
  included: number;
  excluded: number;
  needsReview: number;
  failed: number;
  /** What ended it early, or kept papers from being judged */
  problem?: string | null;
  frontendCommit: string | null;
  serviceCommit: string | null;
  localChanges: boolean | null;
  config: {
    mode: string;
    voting: boolean;
    models: {
      provider: string;
      model: string;
      temperature: number | null;
      reasoning_effort?: string;
      price?: ModelPrice | null;
    }[];
    promptFingerprint: string;
    testMode: boolean;
    pricesAsOf?: string | null;
  } | null;
  /** Votes that failed, by model, with what the providers said */
  failedVotes?: FailedVotes[];
  /** Calls and tokens per model, as the providers reported them */
  usage?: unknown;
  /** What the run was expected to cost and take, when it started */
  estimate?: ScreeningEstimate | null;
  criteria: {
    researchQuestions: string[];
    inclusionCriteria: string[];
    exclusionCriteria: string[];
  };
  importBatch: { fileName: string; databaseSource: string } | null;
  /** How it stands to the set-up the study has fixed; null when none applies to it */
  setup?: RunSetup | null;
}

const TRIGGER_LABEL: Record<string, string> = {
  import: "Import",
  resume: "Resumed",
  again: "Screened again",
  single: "One paper",
  full_text: "Full text",
  stability: "Stability check",
};

const STATUS_STYLE: Record<RunRecord["status"], string> = {
  RUNNING: "bg-blue-100 text-blue-800",
  FINISHED: "bg-green-100 text-green-800",
  STOPPED: "bg-orange-100 text-orange-800",
};

const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function CriteriaList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ol className="list-decimal pl-5 space-y-0.5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ol>
    </div>
  );
}

/** The votes a run lost: its verdicts rest on the other models, or wait for a person. */
function LostVotes({ of }: { of: FailedVotes[] | undefined }) {
  return of?.map((f) => (
    <div key={`${f.provider}-${f.model}`} className="mt-1 flex gap-1 text-xs text-amber-700">
      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
      <div>
        <span className="break-all font-mono">{f.model ?? f.provider}</span>: {failedVotesText(f)}
        <ul className="list-disc pl-4">
          {f.reasons.map(({ reason, count }) => (
            <li key={reason} className="break-words">
              {f.reasons.length > 1 && `${count} × `}
              {reason}
            </li>
          ))}
        </ul>
      </div>
    </div>
  ));
}

/** What a run cost and took, next to what was expected when it started. */
function RunCost({ run }: { run: RunRecord }) {
  const usage = parseUsage(run.usage);
  const cost = usageCost(usage, run.config?.models);
  const minutes = run.finishedAt
    ? (new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 60_000
    : null;
  const expected = run.estimate;
  const routed = rerouted(usage);
  return (
    <>
      {routed.map((r) => (
        <div
          key={`${r.model}-${r.served}`}
          className="flex gap-1 text-xs text-amber-700"
          title="The provider routed the model asked for to another one"
        >
          <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
          {r.model} answered as {r.served}
        </div>
      ))}
      {usage.length > 0 ? (
        <div title={cost.unpriced.length ? `No price for ${cost.unpriced.join(", ")}` : undefined}>
          {formatUsd(cost.usd)}
          {cost.unpriced.length > 0 && " + unpriced"}
        </div>
      ) : (
        <div className="text-muted-foreground">cost not recorded</div>
      )}
      {minutes !== null && <div>{formatMinutes(minutes)}</div>}
      {expected && (
        <div className="text-xs text-muted-foreground">
          expected {expected.cost_usd ? formatUsd(expected.cost_usd.mid) : "cost unknown"},{" "}
          {formatMinutes(expected.minutes.mid)}
        </div>
      )}
      {usage.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Tokens</summary>
          <div className="mt-1 space-y-0.5">
            {usage.map((u) => (
              <div key={`${u.provider}-${u.model}`} className="font-mono">
                {u.model}: {formatTokens(u.calls)} calls, {formatTokens(u.input_tokens)} in,{" "}
                {formatTokens(u.output_tokens)} out
                {u.reasoning_tokens > 0 && ` (${formatTokens(u.reasoning_tokens)} reasoning)`}
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

/** Every screening run of the study, with what the protocol needs to report it. */
export function ScreeningRuns({
  studyId,
  runs,
  children,
  onFixSetup,
  fixing,
}: {
  studyId: string;
  runs: RunRecord[] | undefined;
  /** Shown between the introduction and the list, e.g. to screen again */
  children?: React.ReactNode;
  /** Fixes the set-up of a run for the study; without it the list only shows how runs stand */
  onFixSetup?: (runId: string) => void;
  fixing?: boolean;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Screening runs</h2>
          <p className="text-sm text-muted-foreground max-w-3xl">
            Each screening is recorded when it starts: the code version of both services, the models
            with their settings, a fingerprint of the prompt wording, and the research questions and
            criteria exactly as the models received them. Every vote points to its run, also in the
            votes CSV (column run_id). Each run also counts the tokens every model used, priced at
            the list prices of its start, next to the cost and time expected when it started.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/studies/${studyId}/screening-runs?download=1`}>
            <Download className="h-4 w-4 mr-1" />
            Download (JSON)
          </a>
        </Button>
      </div>

      {children}

      {!runs ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No screening has run in this study yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Papers</TableHead>
              <TableHead>Cost and time</TableHead>
              <TableHead>Set-up</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.id} className="[&>td]:whitespace-normal [&>td]:align-top">
                <TableCell className="min-w-36 text-sm">
                  <div>{dateTime.format(new Date(run.startedAt))}</div>
                  {run.startedByName && (
                    <div className="text-muted-foreground">by {run.startedByName}</div>
                  )}
                  <Badge variant="secondary" className={cn("mt-1", STATUS_STYLE[run.status])}>
                    {run.status === "RUNNING"
                      ? "Running"
                      : run.status === "FINISHED"
                        ? "Finished"
                        : "Stopped"}
                  </Badge>
                  {run.status === "STOPPED" && !run.endRecorded && (
                    <p className="mt-1 max-w-40 text-xs text-muted-foreground">
                      No end recorded: the server stopped while it ran
                    </p>
                  )}
                  {run.problem && (
                    <p className="mt-1 max-w-64 break-words text-xs text-orange-700">
                      {run.problem}
                    </p>
                  )}
                </TableCell>
                <TableCell className="min-w-44 text-sm">
                  <div>{run.stage === "SCREENING" ? "Title and abstract" : "Full text"}</div>
                  <div className="break-all text-muted-foreground">
                    {TRIGGER_LABEL[run.trigger] ?? run.trigger}
                    {run.importBatch && `: ${run.importBatch.fileName}`}
                  </div>
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      Criteria as sent
                    </summary>
                    <div className="mt-1 max-w-md space-y-2">
                      <CriteriaList
                        title="Research questions"
                        items={run.criteria.researchQuestions}
                      />
                      <CriteriaList title="Inclusion" items={run.criteria.inclusionCriteria} />
                      <CriteriaList title="Exclusion" items={run.criteria.exclusionCriteria} />
                    </div>
                  </details>
                </TableCell>
                <TableCell className="min-w-28 text-sm tabular-nums">
                  <div className="font-medium">{run.paperCount}</div>
                  <div>{run.included} kept</div>
                  {run.needsReview > 0 && <div>{run.needsReview} to review</div>}
                  <div>{run.excluded} excluded</div>
                  {run.failed > 0 && <div className="text-red-700">{run.failed} failed</div>}
                </TableCell>
                <TableCell className="min-w-44 text-sm">
                  <RunCost run={run} />
                </TableCell>
                <TableCell className="min-w-56 text-sm">
                  <div className="font-mono text-xs">
                    version {run.frontendCommit ?? "unknown"}
                    {run.serviceCommit && run.serviceCommit !== run.frontendCommit && (
                      <span
                        className="text-orange-700"
                        title="The python service ran another commit"
                      >
                        {" "}
                        (service {run.serviceCommit})
                      </span>
                    )}
                  </div>
                  {run.localChanges && (
                    <div className="flex gap-1 text-xs text-amber-700">
                      <AlertTriangle className="mt-0.5 h-3 w-3" />
                      local changes
                    </div>
                  )}
                  {run.config ? (
                    <>
                      {run.config.models.map((m) => (
                        <div
                          key={`${m.provider}-${m.model}`}
                          className="break-all font-mono text-xs"
                        >
                          {m.model}
                          {m.reasoning_effort && ` (effort ${m.reasoning_effort})`}
                        </div>
                      ))}
                      <div className="mt-1 text-xs text-muted-foreground">
                        {run.config.mode === "per_criterion"
                          ? "One call per criterion"
                          : "All criteria in one call"}
                        {run.config.voting ? ", majority vote" : ", one model"}
                        {`, prompts ${run.config.promptFingerprint}`}
                        {run.config.testMode && ", TEST MODE (fake models)"}
                      </div>
                    </>
                  ) : (
                    <span className="text-muted-foreground">
                      Not recorded: the python service did not answer
                    </span>
                  )}
                  <LostVotes of={run.failedVotes} />
                  <RunSetupMark run={run} onFix={onFixSetup} fixing={fixing} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
