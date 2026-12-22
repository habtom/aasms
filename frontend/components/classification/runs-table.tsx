import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DEPTHS } from "@/lib/classification";
import type { ClassificationOverview } from "@/lib/services/classification/overview";
import { formatUsd, usageCost } from "@/lib/services/screening/usage";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const STATUS = { RUNNING: "Running", FINISHED: "Finished", STOPPED: "Stopped" } as const;

/** Every classification run with its set-up, for the protocol. */
export function ClassificationRuns({ runs }: { runs: ClassificationOverview["runs"] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Started</TableHead>
          <TableHead>Papers</TableHead>
          <TableHead>Facets</TableHead>
          <TableHead>Set-up</TableHead>
          <TableHead className="text-right">Cost</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((run) => {
          const cost = usageCost(run.usage, run.config?.models);
          const depth = DEPTHS.find((d) => d.id === run.config?.depth)?.label.toLowerCase();
          return (
            <TableRow key={run.id} className="align-top">
              <TableCell className="whitespace-nowrap">
                {dateTime.format(new Date(run.startedAt))}
                <br />
                <Badge variant={run.status === "STOPPED" ? "outline" : "secondary"}>
                  {STATUS[run.status]}
                </Badge>
                {run.startedByName && (
                  <span className="ml-1.5 text-xs text-muted-foreground">{run.startedByName}</span>
                )}
                {run.problem && (
                  <p className="mt-1 max-w-64 whitespace-normal break-words text-xs text-orange-700">
                    {run.problem}
                  </p>
                )}
              </TableCell>
              <TableCell className="tabular-nums">
                {run.done + run.needsReview} of {run.paperCount}
                {run.failed > 0 && (
                  <span className="block text-xs text-red-700">{run.failed} failed</span>
                )}
                {run.needsReview > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    {run.needsReview} with answers to check
                  </span>
                )}
              </TableCell>
              <TableCell className="max-w-64 text-sm">{run.facets.join(", ")}</TableCell>
              <TableCell className="text-sm">
                {run.config?.models.map((m) => m.model).join(", ") || "no model"}
                <span className="block text-xs text-muted-foreground">
                  {[
                    run.config?.voting && "voting",
                    depth,
                    run.config?.promptFingerprint && `prompts ${run.config.promptFingerprint}`,
                    run.config?.testMode && "test mode",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {cost.unpriced.length > 0 ? "no price" : formatUsd(cost.usd)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
