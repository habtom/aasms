"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { authorLine } from "@/lib/author-names";
import { saveBlob, sendJson } from "@/lib/client";
import { publicationYear } from "@/lib/publication-year";
import { toCsv } from "@/lib/services/export/csv";

/** Opens the papers behind a number: what they have in common, and which they are. */
export type OpenPapers = (title: string, sourceIds: string[]) => void;

interface PaperLine {
  id: string;
  title: string;
  authors: string[];
  publicationDate: string | null;
  venue: string | null;
  doi: string | null;
}

export function SourceDrilldown({
  studyId,
  title,
  sourceIds,
  onClose,
}: {
  studyId: string;
  title: string;
  sourceIds: string[];
  onClose: () => void;
}) {
  const { data, error } = useQuery({
    queryKey: ["papers-behind", studyId, sourceIds],
    queryFn: () =>
      sendJson<{ sources: PaperLine[] }>("POST", `/api/studies/${studyId}/sources/by-ids`, {
        ids: sourceIds,
      }),
    meta: { shown: true },
  });
  const save = () => {
    const csv = toCsv(
      ["Title", "Authors", "Year", "Venue", "DOI"],
      (data?.sources ?? []).map((s) => [
        s.title,
        s.authors.join("; "),
        publicationYear(s.publicationDate),
        s.venue,
        s.doi,
      ]),
    );
    saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), "papers.csv");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="pr-8 leading-snug">{title}</DialogTitle>
          <DialogDescription>
            {sourceIds.length} {sourceIds.length === 1 ? "paper" : "papers"}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && !data ? (
            <p className="py-6 text-sm text-red-700">{error.message}</p>
          ) : !data ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <ul className="divide-y">
              {data.sources.map((s) => (
                <li key={s.id} className="py-2 text-sm">
                  <Link
                    href={`/studies/${studyId}/sources/${s.id}`}
                    target="_blank"
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {s.title}
                  </Link>
                  <div className="text-[13px] text-muted-foreground">
                    {[authorLine(s.authors), s.venue, publicationYear(s.publicationDate)]
                      .filter(Boolean)
                      .join(", ")}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={save} disabled={!data}>
            <Download className="mr-1.5 h-4 w-4" />
            CSV
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
