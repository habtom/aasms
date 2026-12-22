"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PHASES } from "@/lib/method-checklist";
import type { MethodChecklist } from "@/lib/services/method/checklist";
import { cn } from "@/lib/utils";
import { useMethodNote } from "./use-method-note";

type Action = MethodChecklist["actions"][number];

const PAGE_WORDS: Record<NonNullable<Action["page"]>, string> = {
  parameters: "Parameters",
  sources: "Sources",
  read: "Read papers",
  screening: "Screening",
  snowballing: "Snowballing",
  classification: "Classification",
};

/** One action: whether it was taken, how one can tell, and a person's word on it. */
function ActionRow({ studyId, action }: { studyId: string; action: Action }) {
  const save = useMethodNote(studyId);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const shown = action.evidence !== null;

  const toggle = () => {
    const next = !action.taken;
    // What agrees with the data needs no word of a person
    save.mutate({ key: action.key, done: next === shown ? null : next });
  };
  return (
    <li className="flex gap-3 py-3">
      <button
        type="button"
        role="checkbox"
        aria-checked={action.taken}
        aria-label={action.label}
        disabled={save.isPending || action.key === "validity"}
        onClick={toggle}
        className={cn(
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border",
          action.taken ? "border-primary bg-primary text-primary-foreground" : "border-input",
          action.key === "validity" && "cursor-default",
        )}
      >
        {action.taken && <Check className="h-3.5 w-3.5" />}
      </button>
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        <div className="font-medium">{action.label}</div>
        {action.evidence && <p className="text-[13px] text-muted-foreground">{action.evidence}</p>}
        {action.said !== null && (
          <p className="text-[13px] text-muted-foreground">
            {action.said ? "Ticked" : "Taken off"} by {action.by ?? "a person"}
            {action.said ? "." : ", although the data show it."}
          </p>
        )}
        {!action.taken && action.said === null && (
          <p className="text-[13px] text-muted-foreground">
            {action.hint}
            {action.page && (
              <Link
                href={`/studies/${studyId}/${action.page}`}
                className="ml-1.5 inline-flex items-center gap-0.5 font-medium text-foreground underline-offset-2 hover:underline"
              >
                {PAGE_WORDS[action.page]}
                <ArrowRight className="h-3 w-3" />
              </Link>
            )}
          </p>
        )}
        {editing ? (
          <div className="max-w-2xl space-y-2">
            <Textarea
              rows={2}
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
              aria-label={`Note on: ${action.label}`}
              placeholder="How it was done, by whom and when. It goes into the table for the paper."
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({ key: action.key, note }, { onSuccess: () => setEditing(false) })
                }
              >
                Save
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          action.note && <p className="max-w-2xl whitespace-pre-wrap">{action.note}</p>
        )}
      </div>
      {!editing && action.key !== "validity" && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 text-muted-foreground"
          onClick={() => {
            setNote(action.note ?? "");
            setEditing(true);
          }}
        >
          <PencilLine className="mr-1.5 h-3.5 w-3.5" />
          Note
        </Button>
      )}
    </li>
  );
}

/** The 26 actions, by the phases of a mapping study. */
export function Actions({ studyId, actions }: { studyId: string; actions: Action[] }) {
  const phases = [...new Set(actions.map((a) => a.phase))];
  return (
    <div className="space-y-6">
      {phases.map((phase) => (
        <section key={phase}>
          <h3 className="border-b pb-1.5 text-sm font-semibold">{PHASES[phase].label}</h3>
          <ul className="divide-y">
            {actions
              .filter((a) => a.phase === phase)
              .map((action) => (
                <ActionRow key={action.key} studyId={studyId} action={action} />
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
