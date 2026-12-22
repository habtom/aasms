"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Merge, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { KIND_WORDS, type FacetKind, type LibraryFacet } from "@/lib/facet-library";
import { RequestError, sendJson } from "@/lib/client";
import type { ClassificationOverview } from "@/lib/services/classification/overview";
import { cn } from "@/lib/utils";

type OverviewFacet = ClassificationOverview["facets"][number];

export interface FacetDraft {
  id: string | null;
  name: string;
  description: string;
  kind: FacetKind;
  required: boolean;
  metadataField: "publicationDate" | "venueType" | "venue";
  standardKey: string | null;
  researchQuestionIds: string[];
  categories: { id?: string; name: string; description: string; standardKey?: string | null }[];
  /** Papers in each category now, by its id */
  papersIn: Record<string, number>;
}

export const newFacet = (): FacetDraft => ({
  id: null,
  name: "",
  description: "",
  kind: "one",
  required: true,
  metadataField: "publicationDate",
  standardKey: null,
  researchQuestionIds: [],
  categories: [
    { name: "", description: "" },
    { name: "", description: "" },
  ],
  papersIn: {},
});

export const fromLibrary = (facet: LibraryFacet): FacetDraft => ({
  ...newFacet(),
  name: facet.name,
  description: facet.description,
  kind: facet.kind,
  required: facet.required,
  standardKey: facet.key,
  categories: facet.categories.map((c) => ({ ...c })),
});

export const fromFacet = (
  facet: OverviewFacet & { metadataField?: string | null },
  questions: ClassificationOverview["researchQuestions"],
): FacetDraft => ({
  id: facet.id,
  name: facet.name,
  description: facet.description ?? "",
  kind: facet.concepts
    ? "concepts"
    : facet.metadata
      ? "record"
      : facet.multiple
        ? "several"
        : "one",
  required: facet.required,
  metadataField: (facet.metadataField ?? "publicationDate") as FacetDraft["metadataField"],
  standardKey: facet.standardKey,
  researchQuestionIds: questions.filter((q) => q.facetIds.includes(facet.id)).map((q) => q.id),
  categories: facet.categories.map((c) => ({ ...c, description: c.description ?? "" })),
  papersIn: facet.papersIn,
});

const FIELDS = [
  { id: "publicationDate", label: "Year of publication", hint: "for example 2024, 2020-2022" },
  { id: "venueType", label: "Type of venue", hint: "for example Journal, Conference" },
  { id: "venue", label: "Name of the venue", hint: "the exact names" },
] as const;

/** One facet with its question, its kind and its categories with their definitions. */
export function FacetEditor({
  studyId,
  draft: initial,
  questions,
  onClose,
  onSaved,
}: {
  studyId: string;
  draft: FacetDraft;
  questions: ClassificationOverview["researchQuestions"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  // What the server says would be lost, until the person agrees or not
  const [consent, setConsent] = useState<string | null>(null);
  const set = (more: Partial<FacetDraft>) => setDraft((d) => ({ ...d, ...more }));
  const setCategory = (i: number, more: Partial<FacetDraft["categories"][number]>) =>
    set({ categories: draft.categories.map((c, j) => (j === i ? { ...c, ...more } : c)) });
  const move = (i: number, by: number) => {
    const categories = [...draft.categories];
    const [moved] = categories.splice(i, 1);
    categories.splice(i + by, 0, moved);
    set({ categories });
  };
  const withCategories = draft.kind !== "concepts";
  const filled = draft.categories.filter((c) => c.name.trim());

  const save = async (force = false) => {
    setSaving(true);
    const url = `/api/studies/${studyId}/facets`;
    try {
      await sendJson(
        draft.id ? "PUT" : "POST",
        draft.id ? `${url}/${draft.id}${force ? "?force=1" : ""}` : url,
        {
          name: draft.name,
          description: draft.description,
          kind: draft.kind,
          required: draft.required,
          metadataField: draft.kind === "record" ? draft.metadataField : null,
          standardKey: draft.standardKey,
          researchQuestionIds: draft.researchQuestionIds,
          categories: withCategories ? filled : [],
        },
      );
      onSaved();
    } catch (e) {
      if (e instanceof RequestError && e.status === 409 && e.details.papers) {
        setConsent(e.message);
      } else {
        toast.error(e instanceof Error ? e.message : "The facet was not saved");
      }
    } finally {
      setSaving(false);
    }
  };

  const merge = async (from: string, into: string) => {
    setSaving(true);
    try {
      await sendJson("POST", `/api/studies/${studyId}/facets/${draft.id}/merge`, { from, into });
      const papers = (draft.papersIn[from] ?? 0) + (draft.papersIn[into] ?? 0);
      set({
        categories: draft.categories.filter((c) => c.id !== from),
        papersIn: { ...draft.papersIn, [into]: papers },
      });
      toast.success("The two categories are one now");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The categories were not merged");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? `Change "${initial.name}"` : "New facet"}</DialogTitle>
          <DialogDescription>
            The models get the question and every definition as you write them here. The clearer
            they are, the better two readers agree, too.
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex-1 space-y-5 overflow-y-auto px-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="facet-name">Name</Label>
              <Input
                id="facet-name"
                value={draft.name}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="Domain"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="facet-question">Question it asks of each paper</Label>
              <Textarea
                id="facet-question"
                rows={2}
                value={draft.description}
                onChange={(e) => set({ description: e.target.value })}
                placeholder="In which domain are the agents used?"
              />
            </div>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">What an answer is</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(KIND_WORDS) as FacetKind[]).map((kind) => (
                <label
                  key={kind}
                  className={cn(
                    "flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted/60",
                    draft.kind === kind && "border-primary bg-primary/5",
                  )}
                >
                  <input
                    type="radio"
                    name="facet-kind"
                    checked={draft.kind === kind}
                    onChange={() => set({ kind })}
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <span>
                    <span className="font-medium">{KIND_WORDS[kind].label}</span>
                    <span className="block text-[13px] text-muted-foreground">
                      {KIND_WORDS[kind].text}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {draft.kind === "record" && (
            <div className="space-y-1.5">
              <Label htmlFor="facet-field">Field of the record</Label>
              <select
                id="facet-field"
                value={draft.metadataField}
                onChange={(e) =>
                  set({ metadataField: e.target.value as FacetDraft["metadataField"] })
                }
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {FIELDS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                A paper goes into the category its record names:{" "}
                {FIELDS.find((f) => f.id === draft.metadataField)?.hint}.
              </p>
            </div>
          )}

          {withCategories && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Categories</p>
              {draft.categories.map((category, i) => (
                <div key={category.id ?? `new-${i}`} className="rounded-md border p-2">
                  <div className="flex items-center gap-1">
                    <Input
                      aria-label={`Category ${i + 1}`}
                      value={category.name}
                      onChange={(e) => setCategory(i, { name: e.target.value })}
                      placeholder={`Category ${i + 1}`}
                      className="h-8 font-medium"
                    />
                    {category.id && draft.papersIn[category.id] > 0 && (
                      <span className="whitespace-nowrap px-1 text-xs text-muted-foreground tabular-nums">
                        {draft.papersIn[category.id]} papers
                      </span>
                    )}
                    <IconButton label="Up" disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp className="h-4 w-4" />
                    </IconButton>
                    <IconButton
                      label="Down"
                      disabled={i === draft.categories.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </IconButton>
                    {draft.id && category.id && draft.categories.length > 1 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label={`Merge ${category.name}`}
                            title="Merge into another category"
                            disabled={saving}
                          >
                            <Merge className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Merge into, at once</DropdownMenuLabel>
                          {draft.categories
                            .filter((c) => c.id && c.id !== category.id)
                            .map((c) => (
                              <DropdownMenuItem
                                key={c.id}
                                onClick={() => merge(category.id!, c.id!)}
                              >
                                {c.name}
                              </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    <IconButton
                      label={`Remove ${category.name || `category ${i + 1}`}`}
                      onClick={() =>
                        set({ categories: draft.categories.filter((_, j) => j !== i) })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </IconButton>
                  </div>
                  {draft.kind !== "record" && (
                    <Textarea
                      aria-label={`Definition of category ${i + 1}`}
                      rows={1}
                      value={category.description}
                      onChange={(e) => setCategory(i, { description: e.target.value })}
                      placeholder="Definition: what belongs here, and what does not"
                      className="mt-1.5 min-h-9 text-[13px]"
                    />
                  )}
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  set({ categories: [...draft.categories, { name: "", description: "" }] })
                }
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Add a category
              </Button>
            </div>
          )}

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.required}
              onChange={(e) => set({ required: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span>
              Every paper should have a value
              <span className="block text-[13px] text-muted-foreground">
                Otherwise &quot;does not apply&quot; is an answer, too.
              </span>
            </span>
          </label>

          {questions.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="mb-1 text-sm font-medium">Research questions it answers</legend>
              {questions.map((q, i) => (
                <label key={q.id} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.researchQuestionIds.includes(q.id)}
                    onChange={(e) =>
                      set({
                        researchQuestionIds: e.target.checked
                          ? [...draft.researchQuestionIds, q.id]
                          : draft.researchQuestionIds.filter((id) => id !== q.id),
                      })
                    }
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <span>
                    <span className="font-medium">RQ{i + 1}</span> {q.question}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => save()} disabled={saving || !draft.name.trim()}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
        <Consent text={consent} onCancel={() => setConsent(null)} onAgree={() => save(true)} />
      </DialogContent>
    </Dialog>
  );
}

function IconButton({
  label,
  children,
  ...props
}: { label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8 shrink-0"
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </Button>
  );
}

/** Asks before papers lose their place. */
export function Consent({
  text,
  onCancel,
  onAgree,
}: {
  text: string | null;
  onCancel: () => void;
  onAgree: () => void;
}) {
  return (
    <AlertDialog open={text !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Go on with this change?</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onCancel();
              onAgree();
            }}
          >
            Go on
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
