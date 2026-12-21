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
}

const TRIGGER_LABEL: Record<string, string> = {
  import: "Import",
  resume: "Resumed",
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
  isLoading,
}: {
  studyId: string;
  runs: RunRecord[] | undefined;
  isLoading: boolean;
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

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !runs || runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No screening has run in this study yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>What</TableHead>
              <TableHead className="text-right">Papers</TableHead>
              <TableHead>Outcome</TableHead>
              <TableHead>Cost and time</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Version</TableHead>
              <TableHead>Models</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.id} className="align-top">
                <TableCell className="whitespace-nowrap text-sm">
                  {dateTime.format(new Date(run.startedAt))}
                  {run.startedByName && (
                    <div className="text-muted-foreground">by {run.startedByName}</div>
                  )}
                </TableCell>
                <TableCell className="text-sm">
                  <div>{run.stage === "SCREENING" ? "Title and abstract" : "Full text"}</div>
                  <div className="text-muted-foreground">
                    {TRIGGER_LABEL[run.trigger] ?? run.trigger}
                    {run.importBatch && `: ${run.importBatch.fileName}`}
                  </div>
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">
                      Criteria as sent
                    </summary>
                    <div className="mt-1 space-y-2 max-w-md">
                      <CriteriaList
                        title="Research questions"
                        items={run.criteria.researchQuestions}
                      />
                      <CriteriaList title="Inclusion" items={run.criteria.inclusionCriteria} />
                      <CriteriaList title="Exclusion" items={run.criteria.exclusionCriteria} />
                    </div>
                  </details>
                </TableCell>
                <TableCell className="text-right tabular-nums">{run.paperCount}</TableCell>
                <TableCell className="text-sm whitespace-nowrap">
                  <div>{run.included} kept</div>
                  <div>{run.excluded} excluded</div>
                  {run.needsReview > 0 && <div>{run.needsReview} to review</div>}
                  {run.failed > 0 && <div className="text-red-700">{run.failed} failed</div>}
                </TableCell>
                <TableCell className="text-sm whitespace-nowrap">
                  <RunCost run={run} />
                </TableCell>
                <TableCell>
                  <Badge variant="secondary" className={STATUS_STYLE[run.status]}>
                    {run.status === "RUNNING"
                      ? "Running"
                      : run.status === "FINISHED"
                        ? "Finished"
                        : "Stopped"}
                  </Badge>
                  {run.status === "STOPPED" && !run.endRecorded && (
                    <p className="text-xs text-muted-foreground mt-1 max-w-40">
                      No end recorded: the server stopped while it ran
                    </p>
                  )}
                </TableCell>
                <TableCell className="text-sm font-mono">
                  <div>{run.frontendCommit ?? "unknown"}</div>
                  {run.serviceCommit && run.serviceCommit !== run.frontendCommit && (
                    <div className="text-orange-700" title="The python service ran another commit">
                      service {run.serviceCommit}
                    </div>
                  )}
                  {run.localChanges && (
                    <div className="flex gap-1 font-sans text-xs text-amber-700">
                      <AlertTriangle className="h-3 w-3 mt-0.5" />
                      local changes
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-sm">
                  {run.config ? (
                    <>
                      {run.config.models.map((m) => (
                        <div key={`${m.provider}-${m.model}`} className="font-mono text-xs">
                          {m.model}
                          {m.reasoning_effort && ` (effort ${m.reasoning_effort})`}
                        </div>
                      ))}
                      <div className="text-xs text-muted-foreground mt-1">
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
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
