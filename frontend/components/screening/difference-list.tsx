"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PaperText, ToolView } from "@/components/screening/paper-reading";
import {
  countCauses,
  DIFFERENCE_CAUSES,
  isDifferenceCause,
  type DifferenceCause,
} from "@/lib/differences";
import type { Difference } from "@/lib/services/screening/evaluation-service";
import type { PaperRecord } from "@/lib/services/screening/paper-record";

const PERSON_WORD = { INCLUDE: "included", UNCERTAIN: "uncertain", EXCLUDE: "excluded" } as const;
const TOOL_WORD = { INCLUDE: "kept", REVIEW: "left for review", EXCLUDE: "excluded" } as const;

function DifferenceRow({
  studyId,
  rater,
  runId,
  difference: d,
}: {
  studyId: string;
  rater: string;
  runId: string | null;
  difference: Difference;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(d.causeNote ?? "");

  const { data: paper, error } = useQuery<PaperRecord>({
    queryKey: ["screening-record", studyId, d.sourceId, runId],
    enabled: open,
    queryFn: async () => {
      const query = runId ? `?run=${runId}` : "";
      const res = await fetch(
        `/api/studies/${studyId}/sources/${d.sourceId}/screening-record${query}`,
      );
      if (!res.ok) throw new Error("Failed to load the paper");
      return res.json();
    },
  });

  const save = useMutation({
    mutationFn: async (change: { cause?: DifferenceCause | null; note?: string }) => {
      const res = await fetch(`/api/studies/${studyId}/reference-decisions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: d.sourceId, rater, ...change }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Not saved");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["evaluation", studyId] }),
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <li className="rounded-lg border" data-testid="difference">
      <div className="flex flex-wrap items-start gap-3 p-3">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 basis-80 items-start gap-2 text-left"
        >
          {open ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 text-sm">
            <span className="font-medium">{d.title}</span>
            <span className="block text-muted-foreground">
              {rater}: {PERSON_WORD[d.person]}
              {d.reason && ` (${d.reason})`}. Tool: {TOOL_WORD[d.tool]}
              {d.criteria.length > 0 &&
                `, ${d.criteria[0].open ? "open on" : "because of"} ${d.criteria.map((c) => c.label).join(", ")}`}
              .{d.note && ` Note: ${d.note}`}
            </span>
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={isDifferenceCause(d.cause) ? d.cause : "none"}
            onValueChange={(value) =>
              save.mutate({ cause: value === "none" ? null : (value as DifferenceCause) })
            }
          >
            <SelectTrigger className="h-8 w-64 text-sm" aria-label="Why they differ">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Why do they differ?</SelectItem>
              {(Object.keys(DIFFERENCE_CAUSES) as DifferenceCause[]).map((cause) => (
                <SelectItem key={cause} value={cause}>
                  {DIFFERENCE_CAUSES[cause].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            className="h-8 w-56 text-sm"
            placeholder="Note"
            aria-label="Note on the difference"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => note !== (d.causeNote ?? "") && save.mutate({ note })}
          />
        </div>
      </div>
      {open && (
        <div className="grid gap-6 border-t p-4 lg:grid-cols-2">
          {paper ? (
            <>
              <div>
                <PaperText paper={paper} />
                <Link
                  href={`/studies/${studyId}/sources/${d.sourceId}`}
                  className="mt-3 inline-block text-sm underline underline-offset-2"
                >
                  Open the paper&apos;s page
                </Link>
              </div>
              <ToolView paper={paper} />
            </>
          ) : error ? (
            <p className="text-sm text-red-700">{error.message}</p>
          ) : (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          )}
        </div>
      )}
    </li>
  );
}

/** Every paper on which the person and the tool differ, to read again and note why. */
export function DifferenceList({
  studyId,
  rater,
  runId,
  differences,
}: {
  studyId: string;
  rater: string;
  runId: string | null;
  differences: Difference[];
}) {
  if (differences.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {rater} and the tool agree on every paper compared.
      </p>
    );
  }
  const groups = [
    {
      kind: "missed" as const,
      title: `${rater} passed on, the tool excluded`,
      hint: "The papers a screening with the tool would lose. Read every one.",
    },
    {
      kind: "extra" as const,
      title: `${rater} excluded, the tool passed on`,
      hint: "Extra reading: a person drops them later.",
    },
  ];
  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-muted-foreground">
        Open a paper to read its abstract next to the models&apos; reasons, then note why the two
        differ. {countCausesText(differences)}
      </p>
      {groups.map(({ kind, title, hint }) => {
        const papers = differences.filter((d) => d.kind === kind);
        return (
          <div key={kind} className="space-y-2">
            <h3 className="font-medium">
              {title} ({papers.length})
            </h3>
            {papers.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{hint}</p>
                <ul className="space-y-2">
                  {papers.map((d) => (
                    <DifferenceRow
                      key={d.sourceId}
                      studyId={studyId}
                      rater={rater}
                      runId={runId}
                      difference={d}
                    />
                  ))}
                </ul>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function countCausesText(differences: Difference[]): string {
  const noted = countCauses(differences).filter((c) => c.cause !== "none");
  if (noted.length === 0) return "";
  const parts = noted.map(
    (c) => `${DIFFERENCE_CAUSES[c.cause as DifferenceCause].label.toLowerCase()}: ${c.count}`,
  );
  return `Noted so far: ${parts.join("; ")}.`;
}
