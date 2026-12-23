"use client";

import { useMutation } from "@tanstack/react-query";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { sendJson } from "@/lib/client";

interface PageTextCardProps {
  studyId: string;
  sourceId: string;
  url: string;
  /** Called when the text, or the PDF, is stored */
  onDone: () => void;
}

interface Outcome {
  status: "page" | "pdf" | "none";
  message: string;
  notes: string[];
}

/**
 * For a web page that was added without its text: the tool reads the page now. Without
 * the text, the full-text screening and the classification have nothing to read.
 */
export function PageTextCard({ studyId, sourceId, url, onDone }: PageTextCardProps) {
  const read = useMutation({
    mutationFn: () =>
      sendJson<Outcome>("POST", `/api/studies/${studyId}/sources/${sourceId}/read-page`),
    meta: { shown: true },
    onSuccess: (outcome) => {
      if (outcome.status !== "none") onDone();
    },
  });
  const outcome = read.data;

  return (
    <Card data-testid="page-text">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <FileText className="h-5 w-5 text-muted-foreground" />
          The text of this page is not stored
        </CardTitle>
        <CardDescription>
          The full-text screening and the classification read the text of a page, so this source
          waits for it. The tool can read the page at{" "}
          <span className="break-all font-medium">{url}</span> now, as far as its site lets programs
          read it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button type="button" onClick={() => read.mutate()} disabled={read.isPending}>
          {read.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {read.isPending ? "Reading the page…" : "Read the page"}
        </Button>
        {read.error && (
          <p role="alert" className="text-sm text-destructive">
            {read.error.message}
          </p>
        )}
        {outcome && (
          <div
            role="status"
            className={
              outcome.status === "none"
                ? "rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                : "rounded-md border bg-muted/40 px-3 py-2 text-sm"
            }
          >
            <p>{outcome.message}</p>
            {outcome.notes.map((note) => (
              <p key={note} className="mt-1">
                {note}
              </p>
            ))}
            {outcome.status === "none" && (
              <p className="mt-1 text-xs">
                You can also save the page as a PDF and upload that, or decide on this source
                without its text.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
