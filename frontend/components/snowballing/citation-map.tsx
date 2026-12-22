"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getJson } from "@/lib/client";
import type { StudyMatrix } from "@/lib/services/snowballing/matrix";
import type { SnowballingOverview } from "@/lib/services/snowballing/overview";
import { cn } from "@/lib/utils";
import { snowballingKey } from "./keys";

// A larger matrix is for the file, not for the screen
const SHOWN_UP_TO = 80;

/** Which included paper cites which, and what the gaps in it may mean. */
export function CitationMap({
  studyId,
  overview,
}: {
  studyId: string;
  overview: SnowballingOverview;
}) {
  const [open, setOpen] = useState(false);
  const { citations, groups, included } = overview;
  const url = `/api/studies/${studyId}/snowballing/matrix`;
  const { data, error } = useQuery({
    queryKey: [...snowballingKey(studyId), "matrix"],
    queryFn: () => getJson<StudyMatrix>(url),
    enabled: open,
    meta: { shown: true },
  });
  const share = citations.possible ? (citations.present / citations.possible) * 100 : 0;
  return (
    <div className="space-y-4 text-sm">
      <p>
        {citations.present} citations among the {included} included papers, {share.toFixed(0)}% of
        those that were possible.{" "}
        {groups > 1
          ? `The papers fall into ${groups} groups that do not refer to each other. There may be more such groups nobody has found: another search with other words can tell.`
          : "Every paper is connected with the others by citations."}
      </p>
      <div className="flex flex-wrap gap-2">
        {included <= SHOWN_UP_TO && (
          <Button size="sm" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? "Hide the matrix" : "Show the matrix"}
          </Button>
        )}
        {(["csv", "tex"] as const).map((format) => (
          <Button key={format} asChild size="sm" variant="ghost">
            <a href={`${url}?format=${format}`}>
              <Download className="mr-1.5 h-4 w-4" />
              {format === "csv" ? "CSV" : "LaTeX"}
            </a>
          </Button>
        ))}
      </div>
      {open &&
        (error && !data ? (
          <p className="text-red-700">{error.message}</p>
        ) : !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="border-collapse text-xs" aria-label="Citation matrix">
                <thead>
                  <tr>
                    <th className="p-1 text-left font-normal text-muted-foreground">cites</th>
                    {data.papers.map((p) => (
                      <th key={p.id} title={p.title} className="w-6 p-0.5 font-normal tabular-nums">
                        {p.label.slice(1)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.papers.map((p, i) => (
                    <tr key={p.id}>
                      <th title={p.title} className="p-1 text-left font-normal tabular-nums">
                        {p.label} <span className="text-muted-foreground">{p.year}</span>
                      </th>
                      {data.cells[i].map((cell, j) => (
                        <td
                          key={j}
                          title={
                            cell === "X" ? `${p.title}\ncites\n${data.papers[j].title}` : undefined
                          }
                          className={cn(
                            "h-6 w-6 border text-center",
                            i === j && "bg-muted",
                            cell === "X" && "bg-primary/10 font-semibold",
                            cell === "-" && "text-muted-foreground",
                          )}
                        >
                          {cell === "-" ? "–" : cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ol className="columns-1 gap-8 text-xs text-muted-foreground lg:columns-2">
              {data.papers.map((p) => (
                <li key={p.id} className="break-inside-avoid pb-1">
                  <span className="font-medium text-foreground">{p.label}</span> {p.title}
                </li>
              ))}
            </ol>
          </>
        ))}
    </div>
  );
}
