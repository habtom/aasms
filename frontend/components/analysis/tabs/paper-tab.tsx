"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getJson, saveFile } from "@/lib/client";
import type { TableFormat } from "@/lib/latex";
import { cn } from "@/lib/utils";
import { ExportMenu } from "../shared";

interface ListedTable {
  id: string;
  group: "Method" | "Results" | "Appendix";
  about: string;
  caption: string;
  columns: { title: string; numeric: boolean }[];
  preview: (string | number)[][];
  rows: number;
  note: string | null;
}

/** Every table a mapping study reports, filled from the study, to put into the paper. */
export function PaperTab({ studyId }: { studyId: string }) {
  const { data, error } = useQuery({
    queryKey: ["analysis", studyId, "paper-tables"],
    queryFn: () => getJson<{ tables: ListedTable[] }>(`/api/studies/${studyId}/paper-tables`),
    meta: { shown: true },
  });
  const save = (query: string) =>
    saveFile(`/api/studies/${studyId}/${query}`).catch((e) =>
      toast.error(e instanceof Error ? e.message : "The file could not be saved"),
    );
  const groups = ["Method", "Results", "Appendix"] as const;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Tables for the paper</CardTitle>
            <CardDescription className="max-w-2xl">
              What a mapping study reports, filled from this one. Figures are saved where they are
              shown: the flow diagram on the overview, the map on its own tab.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => save("paper-tables?format=tex")}>
              <Download className="mr-1.5 h-4 w-4" />
              All as LaTeX
            </Button>
            <Button variant="outline" size="sm" onClick={() => save("paper-tables?format=md")}>
              <Download className="mr-1.5 h-4 w-4" />
              All as Markdown
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => save("sources/export?format=bibtex&filter=all")}
            >
              <Download className="mr-1.5 h-4 w-4" />
              References (BibTeX)
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-8">
        {error && !data ? (
          <p className="text-sm text-red-700">{error.message}</p>
        ) : !data ? (
          <Skeleton className="h-80 w-full" />
        ) : (
          groups.map((group) => {
            const tables = data.tables.filter((t) => t.group === group);
            return tables.length === 0 ? null : (
              <section key={group} className="space-y-3">
                <h3 className="font-semibold">{group}</h3>
                {tables.map((table) => (
                  <details key={table.id} className="group rounded-md border">
                    <summary className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm marker:content-none">
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      <span className="flex-1">
                        <span className="font-medium">{table.caption}</span>
                        <span className="block text-[13px] text-muted-foreground">
                          {table.about}. {table.rows} {table.rows === 1 ? "row" : "rows"}.
                        </span>
                      </span>
                      <span onClick={(e) => e.preventDefault()}>
                        <ExportMenu
                          name={table.id}
                          table={(format: TableFormat) =>
                            saveFile(
                              `/api/studies/${studyId}/paper-tables?table=${encodeURIComponent(table.id)}&format=${format}`,
                            )
                          }
                        />
                      </span>
                    </summary>
                    <div className="overflow-x-auto border-t px-4 py-3">
                      <table className="w-full text-[13px]">
                        <thead>
                          <tr className="border-b">
                            {table.columns.map((c, i) => (
                              <th
                                key={i}
                                className={cn(
                                  "px-2 py-1 font-medium",
                                  c.numeric ? "text-right" : "text-left",
                                )}
                              >
                                {c.title}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {table.preview.map((row, i) => (
                            <tr key={i} className="border-b align-top last:border-0">
                              {row.map((cell, j) => (
                                <td
                                  key={j}
                                  className={cn(
                                    "max-w-md px-2 py-1",
                                    table.columns[j]?.numeric && "text-right tabular-nums",
                                  )}
                                >
                                  <span className="line-clamp-3">{cell}</span>
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {(table.rows > table.preview.length || table.note) && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          {table.rows > table.preview.length &&
                            `The first ${table.preview.length} of ${table.rows} rows. `}
                          {table.note}
                        </p>
                      )}
                    </div>
                  </details>
                ))}
              </section>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
