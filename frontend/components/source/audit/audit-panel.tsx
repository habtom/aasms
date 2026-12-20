"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AUDIT_FRACTION,
  auditSampleSize,
  type AuditBatchStatus,
  type AuditDrawInfo,
  type AuditKind,
} from "@/lib/audit";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function drawLine(draw: AuditDrawInfo): string {
  const when = dateFormat.format(new Date(draw.createdAt));
  return draw.kind === "SAMPLE"
    ? `${draw.sampleSize} of ${draw.populationSize} drawn (seed ${draw.seed}, ${when})`
    : `all ${draw.sampleSize} others added (${when})`;
}

/**
 * The check of the screening's exclusions on the Sources page: per import, a
 * random 10% of the exclusions the models agreed on, and the batch rule when a
 * drawn paper should have been kept.
 */
export function AuditPanel({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();

  const { data: batches, isLoading } = useQuery<AuditBatchStatus[]>({
    queryKey: ["audit", studyId],
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/audit`);
      if (!res.ok) throw new Error("Failed to load the exclusion check");
      return (await res.json()).batches;
    },
  });

  const draw = useMutation({
    mutationFn: async (input: { importBatchId: string | null; kind: AuditKind }) => {
      const res = await fetch(`/api/studies/${studyId}/audit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to draw papers");
      return body.draw as { sampleSize: number };
    },
    onSuccess: (result) => {
      toast.success(`${result.sampleSize} papers added to the check`);
      queryClient.invalidateQueries({ queryKey: ["audit", studyId] });
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const nextStep = (batch: AuditBatchStatus) => {
    const busy = draw.isPending;
    switch (batch.next) {
      case "none":
        return <span className="text-muted-foreground">No exclusions the models agreed on</span>;
      case "wait":
        return (
          <span className="text-muted-foreground">
            Screening not finished: {batch.unscreened} papers still waiting
          </span>
        );
      case "draw":
        return (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => draw.mutate({ importBatchId: batch.importBatchId, kind: "SAMPLE" })}
          >
            {busy && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
            Draw {Math.round(AUDIT_FRACTION * 100)}% (
            {auditSampleSize(batch.eligible, AUDIT_FRACTION)} papers)
          </Button>
        );
      case "check": {
        const current = batch.full ?? batch.sample;
        return (
          <span>
            Read the drawn papers: {current?.decided} of {current?.sampleSize} done
          </span>
        );
      }
      case "check_all":
        return (
          <div className="space-y-1">
            <p className="text-orange-700 dark:text-orange-400">
              {batch.sample?.kept} of the sample should have been kept, so all {batch.eligible}{" "}
              other agreed exclusions of this import are read too.
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => draw.mutate({ importBatchId: batch.importBatchId, kind: "FULL" })}
            >
              {busy && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
              Add all {batch.eligible} to the check
            </Button>
          </div>
        );
      case "done":
        return batch.full ? (
          <span>Done: all agreed exclusions read</span>
        ) : (
          <span>Done: no wrong exclusion in the sample</span>
        );
    }
  };

  return (
    <div className="mb-4 rounded-lg border p-4 space-y-3">
      <div className="space-y-1">
        <h3 className="font-semibold">Check of the screening&apos;s exclusions</h3>
        <p className="text-sm text-muted-foreground">
          For each import, a random {Math.round(AUDIT_FRACTION * 100)}% of the exclusions the models
          agreed on is drawn, once its screening has finished. Open each drawn paper below and say
          whether the exclusion was right. If one should have been kept, all the other agreed
          exclusions of that import are read as well. Exclusions with split votes are never drawn:
          read all of them with &quot;Split votes only&quot; on the Excluded tab.
        </p>
      </div>

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !batches || batches.length === 0 ? (
        <p className="text-sm text-muted-foreground">The screening has excluded no papers yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Import</TableHead>
              <TableHead className="text-right">Not drawn</TableHead>
              <TableHead>Drawn</TableHead>
              <TableHead className="text-right">Should be kept</TableHead>
              <TableHead>Next step</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {batches.map((batch) => (
              <TableRow key={batch.importBatchId ?? "none"}>
                <TableCell className="max-w-64 truncate" title={batch.label}>
                  {batch.label}
                </TableCell>
                <TableCell className="text-right tabular-nums">{batch.eligible}</TableCell>
                <TableCell className="text-sm">
                  {[batch.sample, batch.full]
                    .filter((d): d is AuditDrawInfo => d !== null)
                    .map((d) => (
                      <div key={d.id}>{drawLine(d)}</div>
                    ))}
                  {!batch.sample && <span className="text-muted-foreground">Nothing yet</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {(batch.sample?.kept ?? 0) + (batch.full?.kept ?? 0)}
                </TableCell>
                <TableCell className="text-sm">{nextStep(batch)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
