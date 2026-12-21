"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Rate } from "@/lib/evaluation";
import type { SearchCheckSummary } from "@/lib/known-papers";
import { statusLabel } from "@/lib/screening-provenance";

interface KnownPaperRow {
  id: string;
  title: string;
  doi: string | null;
  year: number | null;
  note: string | null;
  match: "doi" | "title" | "title start" | "ambiguous" | "none";
  candidates?: number;
  source: {
    id: string;
    title: string;
    status: string;
    screeningVerdict: string | null;
    standing: "included" | "excluded" | "open";
    excludedBy: string[];
  } | null;
}

interface SearchCheckResponse {
  papers: KnownPaperRow[];
  summary: SearchCheckSummary | null;
}

interface UploadReport {
  saved: number;
  skipped: number[];
  repeated: number;
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

function RateLine({ rate, of }: { rate: Rate | null; of: string }) {
  if (!rate) return <span className="text-muted-foreground">no papers</span>;
  return (
    <span>
      <span className="text-xl font-semibold tabular-nums">{pct(rate.value)}</span>{" "}
      <span className="text-sm text-muted-foreground">
        {rate.count} of {rate.total} {of} (95% CI {pct(rate.low)} to {pct(rate.high)})
      </span>
    </span>
  );
}

const VERDICT: Record<string, string> = {
  INCLUDE: "Kept",
  EXCLUDE: "Excluded",
  REVIEW: "To review",
};

/** Where a known paper is: found or not, and what the screening decided. */
export function foundText(paper: KnownPaperRow): string {
  if (paper.source) {
    return paper.match === "doi"
      ? "Found by DOI"
      : paper.match === "title"
        ? "Found by title"
        : "Found by the start of its title";
  }
  if (paper.match === "ambiguous") {
    return `Not decided: the title fits ${paper.candidates} papers`;
  }
  return "Not found";
}

/**
 * The search checked against papers known to be relevant: how many of them the
 * search found, and what the screening decided on the ones it found.
 */
export function SearchCheck({ studyId }: { studyId: string }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<UploadReport | null>(null);

  const { data, isLoading } = useQuery<SearchCheckResponse>({
    queryKey: ["known-papers", studyId],
    queryFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/known-papers`);
      if (!res.ok) throw new Error("Failed to load the search check");
      return res.json();
    },
  });

  const upload = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("file", file as File);
      const res = await fetch(`/api/studies/${studyId}/known-papers`, {
        method: "POST",
        body: form,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Upload failed");
      return body as UploadReport;
    },
    onSuccess: (result) => {
      setReport(result);
      queryClient.invalidateQueries({ queryKey: ["known-papers", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/studies/${studyId}/known-papers`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to remove the known papers");
    },
    onSuccess: () => {
      setReport(null);
      queryClient.invalidateQueries({ queryKey: ["known-papers", studyId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const summary = data?.summary;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Search check against known papers</h2>
        <p className="text-sm text-muted-foreground max-w-3xl">
          List papers you know to be relevant before the search (a quasi-gold standard, e.g. from
          earlier reviews, a seed set or experts). The check looks for each among this study&apos;s
          papers and shows whether the search found it and what the screening decided. Papers that
          were not found point to gaps in the search string or the sources.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="known-file">Known papers (CSV)</Label>
          <Input
            id="known-file"
            type="file"
            accept=".csv,.txt"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <Button disabled={!file || upload.isPending} onClick={() => upload.mutate()}>
          {upload.isPending ? (
            <Loader2 className="h-4 w-4 mr-1 animate-spin" />
          ) : (
            <Upload className="h-4 w-4 mr-1" />
          )}
          Upload
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          A CSV with a Title or DOI column, or both; Year and Note (e.g. where the paper came from)
          are kept when present. Comma or semicolon separated. A new upload replaces the list.
        </p>
      </div>

      {report && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-sm space-y-1 dark:border-blue-900 dark:bg-blue-950/30">
          <p>
            Saved {report.saved} known papers.
            {report.repeated > 0 && ` ${report.repeated} rows repeated a paper and were skipped.`}
          </p>
          {report.skipped.length > 0 && (
            <p>
              {report.skipped.length} rows have no title or DOI and were skipped: rows{" "}
              {report.skipped.slice(0, 15).join(", ")}
              {report.skipped.length > 15 && " ..."}
            </p>
          )}
        </div>
      )}

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !data || !summary ? (
        <p className="text-sm text-muted-foreground">No known papers uploaded yet.</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm">
              <strong>{summary.known}</strong> known papers
            </span>
            <Button variant="outline" size="sm" asChild>
              <a href={`/api/studies/${studyId}/known-papers?download=1`}>
                <Download className="h-4 w-4 mr-1" />
                Per paper (CSV)
              </a>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm("Remove the known papers?")) remove.mutate();
              }}
            >
              Remove the known papers
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Found by the search</p>
              <RateLine rate={summary.foundRate} of="known papers are in the study" />
              {summary.ambiguous > 0 && (
                <p className="text-xs text-muted-foreground">
                  {summary.ambiguous} fit several papers by title and count as not found; give them
                  a DOI.
                </p>
              )}
            </div>
            <div className="rounded-lg border p-4 space-y-1">
              <p className="text-sm font-medium">Passed on by the screening</p>
              <RateLine
                rate={summary.passedOnRate}
                of="found papers the screening kept or left for review"
              />
              <p className="text-xs text-muted-foreground">
                Kept {summary.screening.kept}, to review {summary.screening.review}, excluded{" "}
                {summary.screening.excluded}
                {summary.screening.notScreened > 0 &&
                  `, not screened ${summary.screening.notScreened}`}
                . Now: {summary.now.included} included, {summary.now.excluded} excluded,{" "}
                {summary.now.open} open.
              </p>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Known paper</TableHead>
                <TableHead>Search</TableHead>
                <TableHead>Screening</TableHead>
                <TableHead>Status now</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.papers.map((paper) => (
                <TableRow key={paper.id} className="align-top">
                  <TableCell className="max-w-md">
                    <p className="font-medium">{paper.title || paper.doi}</p>
                    <p className="text-xs text-muted-foreground">
                      {[paper.doi && paper.title ? paper.doi : null, paper.year, paper.note]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </TableCell>
                  <TableCell className={paper.source ? "" : "text-red-700 dark:text-red-400"}>
                    {paper.source ? (
                      <Link
                        href={`/studies/${studyId}/sources/${paper.source.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {foundText(paper)}
                      </Link>
                    ) : (
                      foundText(paper)
                    )}
                  </TableCell>
                  <TableCell>
                    {paper.source
                      ? (VERDICT[paper.source.screeningVerdict ?? ""] ?? "Not screened")
                      : ""}
                  </TableCell>
                  <TableCell>
                    {paper.source && (
                      <>
                        <span
                          className={
                            paper.source.standing === "excluded"
                              ? "text-red-700 dark:text-red-400"
                              : ""
                          }
                        >
                          {statusLabel(paper.source.status)}
                        </span>
                        {paper.source.excludedBy.length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            Excluded by: {paper.source.excludedBy.join("; ")}
                          </p>
                        )}
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
