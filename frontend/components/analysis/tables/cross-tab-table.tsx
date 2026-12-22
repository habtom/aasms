"use client";

import { cn } from "@/lib/utils";
import type { CrossTabResult } from "@/types/analysis";
import type { MapCell } from "../charts/map-plot";

/** Two facets crossed: papers per pair of categories; empty pairs stand out. */
export function CrossTabTable({
  data,
  rowName,
  colName,
  onCell,
}: {
  data: CrossTabResult;
  rowName: string;
  colName: string;
  onCell: (cell: MapCell) => void;
}) {
  const cells = new Map(data.cells.map((c) => [`${c.rowId}|${c.colId}`, c]));
  const rowTotal = new Map(data.rowTotals.map((t) => [t.id, t.count]));
  const colTotal = new Map(data.colTotals.map((t) => [t.id, t.count]));
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <caption className="sr-only">
          Papers by {rowName} and {colName}
        </caption>
        <thead>
          <tr className="border-b bg-muted/50 align-bottom">
            <th scope="col" className="px-3 py-2 text-left font-medium">
              {rowName}
            </th>
            {data.colLabels.map((col) => (
              <th key={col.id} scope="col" className="min-w-16 px-2 py-2 text-center font-medium">
                {col.label}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-center font-semibold">
              Papers
            </th>
          </tr>
        </thead>
        <tbody>
          {data.rowLabels.map((row) => (
            <tr key={row.id} className="border-b">
              <th scope="row" className="px-3 py-1.5 text-left font-normal">
                {row.label}
              </th>
              {data.colLabels.map((col) => {
                const cell = cells.get(`${row.id}|${col.id}`);
                const count = cell?.count ?? 0;
                return (
                  <td
                    key={col.id}
                    className={cn("p-0.5 text-center", count === 0 && "bg-amber-50")}
                  >
                    {count === 0 ? (
                      <span className="tabular-nums text-amber-800">0</span>
                    ) : (
                      <button
                        type="button"
                        className="w-full rounded px-2 py-1 tabular-nums hover:bg-primary/10"
                        aria-label={`${row.label}, ${col.label}: ${count} papers`}
                        onClick={() =>
                          onCell({
                            rowLabel: row.label,
                            colLabel: col.label,
                            count,
                            sourceIds: cell!.sourceIds,
                          })
                        }
                      >
                        {count}
                      </button>
                    )}
                  </td>
                );
              })}
              <td className="px-3 text-center font-medium tabular-nums">
                {rowTotal.get(row.id) ?? 0}
              </td>
            </tr>
          ))}
          <tr className="bg-muted/50 font-medium">
            <th scope="row" className="px-3 py-1.5 text-left font-medium">
              Papers
            </th>
            {data.colLabels.map((col) => (
              <td key={col.id} className="text-center tabular-nums">
                {colTotal.get(col.id) ?? 0}
              </td>
            ))}
            <td className="text-center tabular-nums">{data.grandTotal}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
