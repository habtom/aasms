"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { CodingDesk } from "@/components/classification/coding-desk";
import { classificationKey } from "@/components/classification/run-panel";
import { StudyLayout } from "@/components/layout/study-layout";
import { NotLoaded } from "@/components/shared/not-loaded";
import { getJson, sendJson } from "@/lib/client";
import type { CodingState, CodingStep } from "@/lib/services/classification/coding";

/** Grouping the concepts of an open facet into the categories of the map. */
export default function CodingPage() {
  const params = useParams();
  const [studyId, facetId] = [params.id as string, params.facetId as string];
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<"step" | "suggest" | null>(null);
  const url = `/api/studies/${studyId}/facets/${facetId}/coding`;
  const key = ["coding", facetId];
  const { data, error, refetch } = useQuery({
    queryKey: key,
    queryFn: () => getJson<CodingState>(url),
    meta: { shown: true },
  });

  const send = async (what: "step" | "suggest", target: string, body?: object) => {
    setBusy(what);
    try {
      queryClient.setQueryData(key, await sendJson<CodingState>("POST", target, body));
      for (const k of [classificationKey(studyId), ["paper-facets", studyId]]) {
        queryClient.invalidateQueries({ queryKey: k });
      }
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The step was not saved");
      // Someone else may have changed the coding: show it as it is
      queryClient.invalidateQueries({ queryKey: key });
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <StudyLayout studyId={studyId} studyTitle={data?.study ?? "Classification"}>
      <div className="container mx-auto space-y-5 px-4 py-6">
        <div>
          <Link
            href={`/studies/${studyId}/classification`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Classification
          </Link>
          <h1 className="mt-1 text-xl font-bold">
            {data ? `${data.facet.name}: from concepts to categories` : "Coding"}
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            The concepts come from the papers, in their own words. Group those that say the same
            kind of thing, and define each group so that someone else would sort alike. Every step
            is saved, and the papers move with it.
          </p>
        </div>
        {!data ? (
          <NotLoaded
            what="facet"
            error={error}
            onRetry={refetch}
            back={{ href: `/studies/${studyId}/classification`, label: "Classification" }}
          />
        ) : (
          <CodingDesk
            studyId={studyId}
            state={data}
            busy={busy}
            onStep={(step: CodingStep) => send("step", url, step)}
            onSuggest={() => send("suggest", `${url}/suggest`)}
          />
        )}
      </div>
    </StudyLayout>
  );
}
