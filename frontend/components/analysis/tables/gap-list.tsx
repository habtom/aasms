"use client";

import { cn } from "@/lib/utils";
import type { GapAnalysis } from "@/types/analysis";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

function Marks({
  title,
  empty,
  items,
}: {
  title: string;
  empty: boolean;
  items: { key: string; text: string; count: number }[];
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="mb-1.5 text-sm text-muted-foreground">{title}</h4>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li
            key={item.key}
            className={cn(
              "rounded-md border px-2 py-0.5 text-[13px]",
              empty
                ? "border-red-300 bg-red-50 text-red-900"
                : "border-amber-300 bg-amber-50 text-amber-900",
            )}
          >
            {item.text}
            {!empty && <span className="ml-1 opacity-70">({item.count})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Where the map is empty or thin: by facet, then by pairs of facets. */
export function GapList({ data }: { data: GapAnalysis }) {
  const few = `Few papers (${data.threshold} or fewer)`;
  const singles = data.singleDimensionGaps;
  const empty = singles.reduce((sum, f) => sum + f.empty.length, 0);
  const thin = singles.reduce((sum, f) => sum + f.gaps.length, 0);
  const pairs = data.crossTabGaps.reduce((sum, p) => sum + p.gaps.length, 0);
  return (
    <div className="space-y-6">
      <p className="text-sm">
        {empty + thin + pairs === 0
          ? `Every category and every pair of categories has more than ${many(data.threshold, "paper")}.`
          : `${many(empty, "category", "categories")} without a paper, ${thin} with ${data.threshold} or fewer, and ${many(pairs, "pair")} of categories with ${data.threshold} or fewer.`}
      </p>
      {singles
        .filter((f) => f.empty.length + f.gaps.length > 0)
        .map((facet) => (
          <section key={facet.facetId} className="space-y-3">
            <h3 className="font-medium">{facet.facetName}</h3>
            <Marks
              title="No paper"
              empty
              items={facet.empty.map((c) => ({
                key: c.categoryId,
                text: c.categoryName,
                count: 0,
              }))}
            />
            <Marks
              title={few}
              empty={false}
              items={facet.gaps.map((c) => ({
                key: c.categoryId,
                text: c.categoryName,
                count: c.count,
              }))}
            />
          </section>
        ))}
      {data.crossTabGaps.map((pair) => {
        const items = pair.gaps.map((c) => ({
          key: `${c.rowId}|${c.colId}`,
          text: `${c.rowLabel} × ${c.colLabel}`,
          count: c.count,
        }));
        return (
          <details
            key={`${pair.rowFacetId}|${pair.colFacetId}`}
            className="rounded-md border px-4 py-3"
          >
            <summary className="cursor-pointer text-sm">
              <span className="font-medium">
                {pair.rowFacetName} × {pair.colFacetName}
              </span>
              <span className="text-muted-foreground">
                : {items.filter((i) => i.count === 0).length} empty,{" "}
                {items.filter((i) => i.count > 0).length} with few papers
              </span>
            </summary>
            <div className="mt-3 space-y-3">
              <Marks title="No paper" empty items={items.filter((i) => i.count === 0)} />
              <Marks title={few} empty={false} items={items.filter((i) => i.count > 0)} />
            </div>
          </details>
        );
      })}
    </div>
  );
}
