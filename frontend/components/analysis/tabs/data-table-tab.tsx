"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { saveTable, useMappingTable } from "@/hooks/use-analysis-page";
import { authorLine } from "@/lib/author-names";
import { saveFile } from "@/lib/client";
import type { MapFacetInfo } from "@/lib/map-dimensions";
import { cn } from "@/lib/utils";
import { ExportMenu } from "../shared";
import { Nothing } from "../shared/counted";

const PAGE_SIZE = 25;
type Sort = "title" | "year" | "venue";

/** Every included paper with its place on every facet. */
export function DataTableTab({ studyId, facets }: { studyId: string; facets: MapFacetInfo[] }) {
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>("title");
  // What is hidden is kept, not what is shown: a new facet has its column at once
  const [hidden, setHidden] = useState<string[]>([]);
  const { data, error } = useMappingTable(studyId, page, PAGE_SIZE, sort);
  const shown = facets.filter((f) => !hidden.includes(f.id));
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Data table</CardTitle>
            <CardDescription>
              Every included paper with its categories. Words in brackets say why a paper has none.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={sort}
              onValueChange={(v) => {
                setSort(v as Sort);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-[150px]" aria-label="Order">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="title">By title</SelectItem>
                <SelectItem value="year">Newest first</SelectItem>
                <SelectItem value="venue">By venue</SelectItem>
              </SelectContent>
            </Select>
            <ExportMenu
              name="data-table"
              table={(format) =>
                format === "csv"
                  ? saveTable(studyId, "csv", { type: "mapping-table" })
                  : saveFile(`/api/studies/${studyId}/paper-tables?table=map&format=${format}`)
              }
            />
          </div>
        </div>
        {facets.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-2" role="group" aria-label="Columns">
            {facets.map((facet) => {
              const on = !hidden.includes(facet.id);
              return (
                <button
                  key={facet.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setHidden(on ? [...hidden, facet.id] : hidden.filter((id) => id !== facet.id))
                  }
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs",
                    on
                      ? "border-primary bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  {facet.name}
                </button>
              );
            })}
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {error && !data ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Skeleton className="h-80 w-full" />
        ) : data.total === 0 ? (
          <Nothing>No paper is included yet.</Nothing>
        ) : (
          <>
            <div className="max-h-[70vh] overflow-auto rounded-md border">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted">
                  <tr>
                    <th scope="col" className="min-w-80 px-3 py-2 text-left font-medium">
                      Paper
                    </th>
                    <th scope="col" className="px-3 py-2 text-left font-medium">
                      Year
                    </th>
                    {shown.map((facet) => (
                      <th
                        key={facet.id}
                        scope="col"
                        className="min-w-44 px-3 py-2 text-left font-medium"
                      >
                        {facet.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.sources.map((source) => (
                    <tr key={source.id} className="border-t align-top">
                      <td className="px-3 py-2">
                        <Link
                          href={`/studies/${studyId}/sources/${source.id}`}
                          className="font-medium underline-offset-2 hover:underline"
                        >
                          {source.title}
                        </Link>
                        <div className="text-xs text-muted-foreground">
                          {[authorLine(source.authors ?? []), source.venue]
                            .filter(Boolean)
                            .join(", ")}
                        </div>
                      </td>
                      <td className="px-3 py-2 tabular-nums">{source.year}</td>
                      {shown.map((facet) => {
                        const words = source.classifications[facet.id] ?? [];
                        return (
                          <td key={facet.id} className="px-3 py-2">
                            {words.length === 0 ? (
                              <span className="text-muted-foreground">not classified</span>
                            ) : (
                              words.map((word) => (
                                <div
                                  key={word}
                                  className={cn(word.startsWith("(") && "text-muted-foreground")}
                                >
                                  {word}
                                </div>
                              ))
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                {(page - 1) * PAGE_SIZE + 1} to {Math.min(page * PAGE_SIZE, data.total)} of{" "}
                {data.total} papers
              </span>
              {pages > 1 && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  Page {page} of {pages}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === pages}
                    onClick={() => setPage(page + 1)}
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
