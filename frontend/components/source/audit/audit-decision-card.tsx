"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Source } from "@/types/source";

/**
 * On the page of a paper drawn for the check of the screening's exclusions: the
 * person reads title and abstract and says whether the exclusion was right.
 */
export function AuditDecisionCard({ studyId, source }: { studyId: string; source: Source }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState(source.auditNote ?? "");

  const save = useMutation({
    mutationFn: async (decision: "EXCLUDE" | "INCLUDE") => {
      const res = await fetch(`/api/studies/${studyId}/sources/${source.id}/audit`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, note }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Failed to save the verdict");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["source", studyId, source.id] });
      queryClient.invalidateQueries({ queryKey: ["study", studyId] });
      queryClient.invalidateQueries({ queryKey: ["audit", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const decision = source.auditDecision;
  const by = source.auditDecidedByName ? ` by ${source.auditDecidedByName}` : "";
  const decidedOn = source.auditDecidedAt
    ? new Date(source.auditDecidedAt).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  return (
    <div className="rounded-md border border-blue-300 bg-blue-50 px-4 py-3 space-y-2 dark:border-blue-900 dark:bg-blue-950/30">
      <p className="text-sm font-medium">
        This paper was drawn for the check of the screening&apos;s exclusions
        {source.auditDraw?.kind === "FULL"
          ? " (all agreed exclusions of its import)."
          : " (random sample)."}{" "}
        Read the title and abstract: was the exclusion right?
      </p>
      <Textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Note (optional), e.g. which criterion the paper meets"
        rows={2}
        className="bg-background"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={decision === "EXCLUDE" ? "default" : "outline"}
          disabled={save.isPending}
          onClick={() => save.mutate("EXCLUDE")}
        >
          Exclusion is right
        </Button>
        <Button
          size="sm"
          variant={decision === "INCLUDE" ? "default" : "outline"}
          disabled={save.isPending}
          onClick={() => save.mutate("INCLUDE")}
        >
          Should have been kept
        </Button>
        {save.isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        {decision && decidedOn && (
          <span className="text-xs text-muted-foreground">
            {decision === "EXCLUDE"
              ? `Exclusion confirmed${by} on ${decidedOn}.`
              : `Kept${by} on ${decidedOn}: the paper is back in Pending, for the full-text step.`}
          </span>
        )}
      </div>
    </div>
  );
}
