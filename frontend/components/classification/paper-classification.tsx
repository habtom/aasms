"use client";

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { needsCheck } from "@/lib/classification";
import { getJson, sendJson } from "@/lib/client";
import type { PaperFacets } from "@/lib/services/classification/paper-facets";
import type { QuoteMark } from "@/lib/quotes";
import { FacetResultCard } from "./facet-result";

export const paperFacetsKey = (studyId: string, sourceId: string) => [
  "paper-facets",
  studyId,
  sourceId,
];

/** The quotes a paper's classification rests on, each with the number of its facet. */
export const facetMarks = (paper: PaperFacets | undefined): QuoteMark[] =>
  (paper?.facets ?? []).flatMap(({ result, concepts }, i) =>
    [result?.quote, ...concepts.map((c) => c.quote)]
      .filter(Boolean)
      .map((quote) => ({ quote, label: `F${i + 1}` })),
  );

/** The classification on a paper's own page: every facet, with a button to run it. */
export function PaperClassification({ studyId, sourceId }: { studyId: string; sourceId: string }) {
  const queryClient = useQueryClient();
  const [running, setRunning] = useState(false);
  const key = paperFacetsKey(studyId, sourceId);
  const url = `/api/studies/${studyId}/sources/${sourceId}`;
  const { data, error } = useQuery({
    queryKey: key,
    queryFn: () => getJson<PaperFacets>(`${url}/facets`),
    meta: { shown: true },
  });
  const changed = (paper: PaperFacets) => {
    queryClient.setQueryData(key, paper);
    for (const name of ["source", "study", "classification", "progress"]) {
      queryClient.invalidateQueries({ queryKey: [name, studyId] });
    }
  };
  const run = async () => {
    setRunning(true);
    try {
      changed(await sendJson<PaperFacets>("POST", `${url}/classify`, {}));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The paper could not be classified");
    } finally {
      setRunning(false);
    }
  };

  if (error && !data) return <p className="text-sm text-red-700">{error.message}</p>;
  // Papers that are out, or still open, have no place on the map
  if (!data || (data.paper.group === null && data.facets.every((f) => !f.result))) return null;
  const answered = data.facets.some((f) => f.result);
  const toCheck = data.facets.filter((f) => f.result && needsCheck(f.result)).length;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Classification</CardTitle>
          <CardDescription>
            {data.facets.length === 0 ? (
              <>
                The scheme has no facets yet.{" "}
                <Link href={`/studies/${studyId}/classification`} className="underline">
                  Set it up
                </Link>
              </>
            ) : !answered ? (
              "Not classified yet"
            ) : toCheck > 0 ? (
              `${toCheck} ${toCheck === 1 ? "answer waits" : "answers wait"} for you`
            ) : (
              "Where the paper stands on the facets of the scheme"
            )}
          </CardDescription>
        </div>
        {data.facets.length > 0 && data.paper.group !== null && (
          <Button size="sm" variant="outline" onClick={run} disabled={running}>
            {running && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {running ? "Classifying" : answered ? "Classify again" : "Classify"}
          </Button>
        )}
      </CardHeader>
      {data.facets.length > 0 && (
        <CardContent className="grid gap-3 md:grid-cols-2">
          {data.facets.map((item) => (
            <FacetResultCard
              key={item.facet.id}
              studyId={studyId}
              sourceId={sourceId}
              item={item}
              onChanged={changed}
            />
          ))}
        </CardContent>
      )}
    </Card>
  );
}
