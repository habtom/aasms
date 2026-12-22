"use client";

import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { MethodChecklist } from "@/lib/services/method/checklist";
import { useMethodNote } from "./use-method-note";

type Kind = MethodChecklist["validity"][number];

function ValidityKind({ studyId, kind }: { studyId: string; kind: Kind }) {
  const save = useMethodNote(studyId);
  // The text being written; null while it is the stored one
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? kind.note;
  const changed = draft !== null && draft !== kind.note;
  return (
    <div className="space-y-2">
      <Label htmlFor={kind.key} className="text-sm font-semibold">
        {kind.label}
      </Label>
      <p className="text-[13px] text-muted-foreground">{kind.question}</p>
      {kind.facts.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-muted-foreground">
          {kind.facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      )}
      <Textarea
        id={kind.key}
        rows={3}
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => changed && save.mutate({ key: kind.key, note: text })}
        placeholder="The threat, what was done about it, and what remains."
      />
      <p className="h-4 text-xs text-muted-foreground" aria-live="polite">
        {save.isPending
          ? "Saving"
          : changed
            ? "Saved when you leave the field"
            : save.isSuccess
              ? "Saved"
              : ""}
      </p>
    </div>
  );
}

/** The threats to validity, each with the figures of the study to discuss it with. */
export function Validity({ studyId, kinds }: { studyId: string; kinds: Kind[] }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {kinds.map((kind) => (
        <ValidityKind key={kind.key} studyId={studyId} kind={kind} />
      ))}
    </div>
  );
}
