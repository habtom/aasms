"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gavel, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getJson, sendJson } from "@/lib/client";
import type { ReadingCriterion } from "@/lib/services/reading/reading-service";
import { hasText, isIncluded, statusWords, type GroupedSource } from "@/lib/source-groups";
import { cn } from "@/lib/utils";

const STAGES = [
  { value: "ABSTRACT", label: "Title and abstract" },
  { value: "FULL_TEXT", label: "The full text" },
] as const;

const CHOICES = [
  { status: "INCLUDED", label: "Include it", text: "It is part of the study." },
  { status: "EXCLUDED", label: "Exclude it", text: "It is out, for the reason below." },
  {
    status: "PENDING",
    label: "Keep it for the full text",
    text: "Title and abstract pass; the full text decides.",
  },
  { status: "NEEDS_REVIEW", label: "Leave it open", text: "It waits under Needs review." },
] as const;

/** A person's word on one paper, from its page. It is logged and stands before the tool's. */
export function DecisionButton({
  studyId,
  source,
}: {
  studyId: string;
  source: GroupedSource & {
    id: string;
    screeningVerdict?: string | null;
    fullTextVerdict?: string | null;
    storagePath?: string | null;
  };
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  // Past the title and abstract with a text at hand, the text is what one reads
  const usual =
    source.fullTextVerdict || isIncluded(source) || (source.status === "PENDING" && hasText(source))
      ? "FULL_TEXT"
      : "ABSTRACT";
  const [stage, setStage] = useState<"ABSTRACT" | "FULL_TEXT">(usual);
  const [saving, setSaving] = useState(false);
  const { data } = useQuery({
    queryKey: ["reading", studyId],
    queryFn: () => getJson<{ criteria: ReadingCriterion[] }>(`/api/studies/${studyId}/reading`),
    enabled: open,
  });
  const out = status === "EXCLUDED";
  const settles = out || status === "INCLUDED";
  const lacking = !status
    ? "Choose what holds"
    : out && !reason && !note.trim()
      ? "Name a criterion, or write the reason as a note"
      : null;

  const save = async () => {
    setSaving(true);
    try {
      await sendJson("PUT", `/api/studies/${studyId}/sources/${source.id}/decision`, {
        status,
        reason: out ? reason || null : null,
        note: note.trim() || null,
        ...(settles && { stage }),
      });
      setOpen(false);
      await queryClient.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The decision was not saved");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        className="h-8"
        onClick={() => {
          setStatus(null);
          setReason("");
          setNote("");
          setStage(usual);
          setOpen(true);
        }}
      >
        <Gavel className="mr-2 h-3.5 w-3.5" />
        Decide
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Your decision on this paper</DialogTitle>
            <DialogDescription>
              It stands at &quot;{statusWords(source)}&quot; now. Your word is logged and goes
              before the tool&apos;s.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2" role="radiogroup" aria-label="Decision">
            {CHOICES.map((choice) => (
              <label
                key={choice.status}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/60",
                  status === choice.status && "border-primary bg-primary/5",
                )}
              >
                <input
                  type="radio"
                  name="decision"
                  checked={status === choice.status}
                  onChange={() => setStatus(choice.status)}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <span>
                  <span className="font-medium">{choice.label}</span>
                  <span className="block text-[13px] text-muted-foreground">{choice.text}</span>
                </span>
              </label>
            ))}
          </div>
          {out && (data?.criteria.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="decision-reason">Criterion</Label>
              <select
                id="decision-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                <option value="">Another reason, in the note</option>
                {data?.criteria.map((c) => (
                  <option key={c.label} value={c.label}>
                    {c.type === "inclusion" ? "Does not meet" : "Meets"} {c.label}:{" "}
                    {c.text.slice(0, 90)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {settles && (
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <legend className="float-left mr-1 font-medium">What you read for it</legend>
              {STAGES.map(({ value, label }) => (
                <label key={value} className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="decision-stage"
                    checked={stage === value}
                    onChange={() => setStage(value)}
                    className="h-4 w-4 accent-primary"
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="decision-note">Note</Label>
            <Textarea
              id="decision-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <DialogFooter className="items-center gap-2">
            {lacking && <span className="mr-auto text-xs text-muted-foreground">{lacking}</span>}
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving || lacking !== null}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
