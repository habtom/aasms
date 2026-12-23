"use client";

import { useState } from "react";
import { ExternalLink, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RequestError, saidBy, sendForm, sendJson } from "@/lib/client";
import type { PdfPlace } from "@/lib/pdf-places";

const OUTCOME = {
  include: "Included on its full text",
  exclude: "Excluded on its full text",
  review: "The full text left a criterion open: the paper waits for you",
} as const;

/**
 * For a paper that passed title and abstract: its PDF, which is screened when it is there.
 * For one that is included already, the PDF is only kept, for the classification.
 *
 * Also for a paper whose stored PDF holds no text (`withoutText`: a scan, a locked file): a
 * copy with text takes its place. Until then no model is asked about the paper's full text.
 */
export function PdfUploadCard({
  studyId,
  sourceId,
  included,
  screens = !included,
  withoutText,
  place,
  onDone,
}: {
  studyId: string;
  sourceId: string;
  included: boolean;
  /** The paper waits for its full text, so it is screened on the PDF as soon as it is there */
  screens?: boolean;
  /** Why the PDF that is stored holds no text, in words */
  withoutText?: string | null;
  /** Where to get it */
  place: PdfPlace;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  /** Why the chosen file may be another paper */
  const [doubt, setDoubt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/studies/${studyId}/sources/${sourceId}`;

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setDoubt(null);
    try {
      const said = await work();
      if (said) toast.success(said);
      onDone();
    } catch (e) {
      if (e instanceof RequestError && e.details.doubt) setDoubt(e.message);
      else toast.error(saidBy(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = (sure = false) =>
    run(async () => {
      const form = new FormData();
      form.append("file", file!);
      const body = await sendForm<{ error?: string; outcome?: string }>(
        `${url}/upload-pdf${sure ? "?sure=1" : ""}`,
        form,
      );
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
          {withoutText ? "Its PDF holds no text" : "Its full text is missing"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {withoutText
            ? screens
              ? `${withoutText} No model is asked about a file without text, so the paper waits for its full-text screening. Upload a copy with text here: it takes the place of this one, and the paper is screened on it. Or read the paper and decide yourself.`
              : `${withoutText} The classification and the search read the text of a PDF, so a copy with text is worth having: upload it here, and it takes the place of this one.`
            : included
              ? "The paper is included without it. With its PDF, the classification can read on where the abstract says too little."
              : "The paper passed title and abstract. With its PDF it is screened again, on the full text."}{" "}
          <a
            href={place.url}
            target="_blank"
            rel="noopener noreferrer"
            className="whitespace-nowrap text-foreground underline underline-offset-2"
          >
            Get it: {place.name}
            {place.free && ", free to read"}
            <ExternalLink className="ml-1 inline h-3.5 w-3.5" />
          </a>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            type="file"
            accept="application/pdf,.pdf"
            aria-label="PDF of the paper"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setDoubt(null);
            }}
            className="max-w-sm"
          />
          <Button onClick={() => upload()} disabled={!file || busy}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {busy ? "Working" : screens ? "Upload and screen" : "Upload"}
          </Button>
        </div>
        {doubt && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <span className="min-w-0 flex-1 basis-72">{doubt}</span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => upload(true)}>
              It is the right one
            </Button>
          </div>
        )}
        {screens && (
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
