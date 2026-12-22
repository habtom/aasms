"use client";

import type { FrequencyItem } from "@/types/analysis";

/** Papers per category, each to open. */
export function FrequencyTable({
  items,
  name,
  onItem,
}: {
  items: FrequencyItem[];
  name: string;
  onItem: (item: FrequencyItem) => void;
}) {
  return (
    <div className="max-h-[560px] overflow-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">
              {name}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Papers
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              %
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-t">
              <td className="px-3 py-1.5">
                {item.count > 0 ? (
                  <button
                    type="button"
                    className="text-left underline-offset-2 hover:underline"
                    onClick={() => onItem(item)}
                  >
                    {item.label}
                  </button>
                ) : (
                  <span className="text-muted-foreground">{item.label}</span>
                )}
              </td>
              <td className="px-3 text-right tabular-nums">{item.count}</td>
              <td className="px-3 text-right tabular-nums text-muted-foreground">
                {item.percentage.toFixed(1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
