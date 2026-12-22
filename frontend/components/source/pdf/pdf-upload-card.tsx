"use client";

import { useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { sendJson } from "@/lib/client";

const OUTCOME = {
  include: "Included on its full text",
  exclude: "Excluded on its full text",
  review: "The full text left a criterion open: the paper waits for you",
} as const;

/**
 * For a paper that passed title and abstract: its PDF, which is screened when it is there.
 * For one that is included already, the PDF is only kept, for the classification.
 */
export function PdfUploadCard({
  studyId,
  sourceId,
  included,
  onDone,
}: {
  studyId: string;
  sourceId: string;
  included: boolean;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/studies/${studyId}/sources/${sourceId}`;

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    try {
      const said = await work();
      if (said) toast.success(said);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "This did not work");
    } finally {
      setBusy(false);
    }
  };

  const upload = () =>
    run(async () => {
      const form = new FormData();
      form.append("file", file!);
      const res = await fetch(`${url}/upload-pdf`, { method: "POST", body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "The PDF could not be stored");
      if (body.error) {
        toast.warning(body.error);
        return null;
      }
      return body.outcome ? OUTCOME[body.outcome as keyof typeof OUTCOME] : "The PDF is stored";
    });

  // A mapping study may include a paper whose text cannot be had; a person says so
  const includeWithoutText = () =>
    run(async () => {
      await sendJson("PUT", `${url}/decision`, {
        status: "INCLUDED",
        note: "Without its full text, which could not be had",
      });
      return "Included without its full text";
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileText className="h-5 w-5" />
          Its full text is missing
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {included
            ? "The paper is included without it. With its PDF, the classification can read on where the abstract says too little."
            : "The paper passed title and abstract. With its PDF it is screened again, on the full text."}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            type="file"
            accept="application/pdf,.pdf"
            aria-label="PDF of the paper"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="max-w-sm"
          />
          <Button onClick={upload} disabled={!file || busy}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {busy ? "Working" : included ? "Upload" : "Upload and screen"}
          </Button>
        </div>
        {!included && (
          <p className="text-sm text-muted-foreground">
            No way to get it?{" "}
            <button
              type="button"
              disabled={busy}
              onClick={includeWithoutText}
              className="underline underline-offset-2 disabled:opacity-60"
            >
              Include the paper without its full text
            </button>
            , as your decision.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
