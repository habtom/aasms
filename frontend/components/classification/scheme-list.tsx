"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, BookMarked, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FACET_LIBRARY, KIND_WORDS } from "@/lib/facet-library";
import { RequestError, sendJson } from "@/lib/client";
import type { ClassificationOverview } from "@/lib/services/classification/overview";
import {
  Consent,
  FacetEditor,
  fromFacet,
  fromLibrary,
  newFacet,
  type FacetDraft,
} from "./facet-editor";
import { classificationKey } from "./run-panel";

type OverviewFacet = ClassificationOverview["facets"][number];

const kindWords = (f: OverviewFacet) =>
  KIND_WORDS[f.concepts ? "concepts" : f.metadata ? "record" : f.multiple ? "several" : "one"]
    .label;

/** The facets of the scheme with their categories and how many papers are in each. */
export function SchemeList({
  studyId,
  overview,
}: {
  studyId: string;
  overview: ClassificationOverview;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<FacetDraft | null>(null);
  const [library, setLibrary] = useState(false);
  const [removing, setRemoving] = useState<{ facet: OverviewFacet; text: string } | null>(null);
  const { facets } = overview;
  const reload = () => {
    for (const key of [classificationKey(studyId), ["facets", studyId], ["progress", studyId]]) {
      queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const remove = async (facet: OverviewFacet, force = false) => {
    try {
      await sendJson(
        "DELETE",
        `/api/studies/${studyId}/facets/${facet.id}${force ? "?force=1" : ""}`,
      );
      reload();
    } catch (e) {
      if (e instanceof RequestError && e.details.papers) setRemoving({ facet, text: e.message });
      else toast.error(e instanceof Error ? e.message : "The facet was not removed");
    }
  };
  const move = async (i: number, by: number) => {
    const ids = facets.map((f) => f.id);
    const [moved] = ids.splice(i, 1);
    ids.splice(i + by, 0, moved);
    try {
      await sendJson("PUT", `/api/studies/${studyId}/facets`, { ids });
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The order was not saved");
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>The scheme</CardTitle>
          <CardDescription>
            The facets by which the papers are sorted. It may change while you classify: every
            change is on record.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setLibrary(true)}>
            <BookMarked className="mr-1.5 h-4 w-4" />
            Standard facets
          </Button>
          <Button size="sm" onClick={() => setDraft(newFacet())}>
            <Plus className="mr-1.5 h-4 w-4" />
            New facet
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {facets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No facets yet. Most studies start with the standard ones, research type and contribution
            type, and a facet for the topic, whose categories come out of the papers.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {facets.map((facet, i) => (
              <li key={facet.id} className="p-4" data-testid={`scheme-${facet.name}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {facet.name}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        {kindWords(facet)}
                        {!facet.required && ", if it applies"}
                      </span>
                    </p>
                    {facet.description && (
                      <p className="text-sm text-muted-foreground">{facet.description}</p>
                    )}
                  </div>
                  <div className="flex items-center">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      aria-label={`Move ${facet.name} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      aria-label={`Move ${facet.name} down`}
                      disabled={i === facets.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      aria-label={`Change ${facet.name}`}
                      onClick={() => setDraft(fromFacet(facet, overview.researchQuestions))}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      aria-label={`Remove ${facet.name}`}
                      onClick={() => remove(facet)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                {facet.categories.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {facet.categories.map((c) => (
                      <li
                        key={c.id}
                        title={c.description ?? undefined}
                        className="rounded-md border bg-muted/40 px-2 py-0.5 text-[13px]"
                      >
                        {c.name}
                        {facet.done > 0 && (
                          <span className="ml-1.5 tabular-nums text-muted-foreground">
                            {facet.papersIn[c.id]}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {!facet.concepts && facet.categories.length === 0 && (
                  <p className="mt-1 text-sm text-amber-700">
                    It has no categories, so no paper can be placed on it.
                  </p>
                )}
                {facet.concepts && (
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                    <span className="text-muted-foreground">
                      {facet.codes === 0
                        ? "Its concepts come with the first classified papers."
                        : `${facet.codes} concepts, ${facet.codesToPlace} still to place`}
                    </span>
                    {facet.codes > 0 && (
                      <Button
                        asChild
                        size="sm"
                        variant={facet.codesToPlace ? "default" : "outline"}
                      >
                        <Link href={`/studies/${studyId}/classification/coding/${facet.id}`}>
                          Group them into categories
                        </Link>
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {draft && (
        <FacetEditor
          studyId={studyId}
          draft={draft}
          questions={overview.researchQuestions}
          onClose={() => {
            setDraft(null);
            reload();
          }}
          onSaved={() => {
            setDraft(null);
            reload();
          }}
        />
      )}
      <Consent
        text={removing?.text ?? null}
        onCancel={() => setRemoving(null)}
        onAgree={() => removing && remove(removing.facet, true)}
      />
      <Dialog open={library} onOpenChange={setLibrary}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Standard facets</DialogTitle>
            <DialogDescription>
              Ready to use and to adapt, after Petersen et al. (2008, 2015).
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3">
            {FACET_LIBRARY.map((facet) => (
              <li key={facet.key} className="flex items-start gap-4 rounded-md border p-3">
                <div className="flex-1 text-sm">
                  <p className="font-semibold">{facet.name}</p>
                  <p className="text-muted-foreground">{facet.about}</p>
                  {facet.categories.length > 0 && (
                    <p className="mt-1 text-[13px]">
                      {facet.categories.map((c) => c.name).join(", ")}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={facets.some((f) => f.standardKey === facet.key)}
                  onClick={() => {
                    setLibrary(false);
                    setDraft(fromLibrary(facet));
                  }}
                >
                  {facets.some((f) => f.standardKey === facet.key) ? "In the scheme" : "Add"}
                </Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
