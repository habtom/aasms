"use client";

import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getJson } from "@/lib/client";
import type { SchemeChangeEntry } from "@/lib/services/classification/changes";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function ChangeList({
  changes,
  facets,
}: {
  changes: SchemeChangeEntry[];
  facets?: boolean;
}) {
  return (
    <ol className="space-y-2 text-sm">
      {changes.map((c) => (
        <li key={c.id} className={cn(c.undoneAt && "text-muted-foreground line-through")}>
          <span className="mr-2 text-xs text-muted-foreground tabular-nums">
            {dateTime.format(new Date(c.createdAt))}
          </span>
          {facets && c.action !== "facet" && <span className="font-medium">{c.facetName}: </span>}
          {c.summary}
          {c.reason && <span className="text-muted-foreground"> ({c.reason})</span>}
          {c.by && <span className="text-xs text-muted-foreground">, {c.by}</span>}
        </li>
      ))}
    </ol>
  );
}

/** How the scheme came about: every change with its date and reason. */
export function SchemeHistory({ studyId }: { studyId: string }) {
  const { data } = useQuery({
    queryKey: ["classification", studyId, "changes"],
    queryFn: () =>
      getJson<{ changes: SchemeChangeEntry[] }>(`/api/studies/${studyId}/classification/changes`),
  });
  if (!data) return null;
  if (data.changes.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing has changed yet.</p>;
  }
  return (
    <div className="space-y-3">
      <Button asChild size="sm" variant="outline">
        <a href={`/api/studies/${studyId}/classification/changes?download=1`}>
          <Download className="mr-1.5 h-4 w-4" />
          Download as CSV
        </a>
      </Button>
      <ChangeList changes={data.changes} facets />
    </div>
  );
}
