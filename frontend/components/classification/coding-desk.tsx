"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Check, Loader2, Merge, Pencil, Plus, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CodingCode, CodingState, CodingStep } from "@/lib/services/classification/coding";
import { cn } from "@/lib/utils";
import { ChangeList } from "./scheme-history";

type Category = CodingState["categories"][number];
type View = "open" | "discarded";

/** What the category dialog is for: a new one, changing one, merging, or removing it. */
type Form =
  | { kind: "create"; codes: string[] }
  | { kind: "edit" | "merge" | "remove"; category: Category }
  | { kind: "discard"; codes: string[] };

interface CodingDeskProps {
  studyId: string;
  state: CodingState;
  busy: "step" | "suggest" | null;
  onStep: (step: CodingStep) => Promise<boolean>;
  onSuggest: () => Promise<boolean>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Concepts on the left, categories on the right. Mark concepts, then put them into a
 * category, a new one, or aside. A model may suggest places; nothing counts until a person
 * accepts it.
 */
export function CodingDesk({ studyId, state, busy, onStep, onSuggest }: CodingDeskProps) {
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [view, setView] = useState<View>("open");
  const [form, setForm] = useState<Form | null>(null);
  const [shown, setShown] = useState<CodingCode | null>(null);
  const [history, setHistory] = useState(false);

  const counts = useMemo(() => {
    const of = (s: CodingCode["state"]) => state.codes.filter((c) => c.state === s).length;
    return { open: of("open"), placed: of("placed"), discarded: of("discarded") };
  }, [state.codes]);
  const wanted = search.trim().toLowerCase();
  const list = state.codes.filter(
    (c) =>
      c.state === view && (!wanted || c.spellings.some((s) => s.toLowerCase().includes(wanted))),
  );
  const suggested = state.codes.filter((c) => c.suggestion);
  const picked = state.codes.filter((c) => marked.has(c.key)).map((c) => c.key);

  const step = async (s: CodingStep) => {
    if (await onStep(s)) {
      setMarked(new Set());
      setForm(null);
    }
  };
  const toggle = (key: string) =>
    setMarked((m) => {
      const next = new Set(m);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const allShown = list.length > 0 && list.every((c) => marked.has(c.key));

  if (state.codes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No concepts yet. They come with the first papers that are classified on this facet.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm">
        <span className="tabular-nums" data-testid="coding-counts">
          {plural(state.codes.length, "concept")} from {plural(state.papers, "paper")}:{" "}
          {counts.placed} placed, {counts.discarded} set aside,{" "}
          <span className="font-semibold">{counts.open} to place</span>
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!state.canUndo || busy !== null}
            onClick={() => step({ step: "undo" })}
            title={state.history.find((h) => !h.undoneAt && h.action !== "suggest")?.summary}
          >
            <Undo2 className="mr-1.5 h-4 w-4" />
            Undo
          </Button>
          <Button size="sm" variant="outline" onClick={() => setHistory(true)}>
            History
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={counts.open === 0 || busy !== null}
            onClick={onSuggest}
          >
            {busy === "suggest" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-1.5 h-4 w-4" />
            )}
            {busy === "suggest" ? "Reading the concepts" : "Suggest places"}
          </Button>
        </div>
      </div>

      {suggested.length > 0 && (
        <Suggestions
          codes={suggested}
          busy={busy !== null}
          onAccept={(codes) => step({ step: "accept", codes })}
          onDismiss={(codes) => step({ step: "dismiss", codes })}
        />
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[24rem_minmax(0,1fr)]">
        <section aria-label="Concepts" className="space-y-3 lg:sticky lg:top-4">
          <div className="flex gap-1 text-sm">
            {(["open", "discarded"] as const).map((v) => (
              <Button
                key={v}
                size="sm"
                variant={view === v ? "default" : "ghost"}
                onClick={() => {
                  setView(v);
                  setMarked(new Set());
                }}
              >
                {v === "open" ? `To place (${counts.open})` : `Set aside (${counts.discarded})`}
              </Button>
            ))}
          </div>
          <Input
            aria-label="Search concepts"
            placeholder="Search concepts"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {list.length > 0 && (
            <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={allShown}
                onChange={() => setMarked(allShown ? new Set() : new Set(list.map((c) => c.key)))}
                className="h-4 w-4 accent-primary"
              />
              Mark all shown
            </label>
          )}
          <ul className="max-h-[60vh] divide-y overflow-y-auto rounded-lg border">
            {list.map((code) => (
              <li
                key={code.key}
                className={cn(
                  "flex items-start gap-2 px-3 py-2",
                  marked.has(code.key) && "bg-primary/5",
                )}
              >
                <input
                  type="checkbox"
                  aria-label={code.label}
                  checked={marked.has(code.key)}
                  onChange={() => toggle(code.key)}
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left text-sm hover:underline"
                  onClick={() => setShown(code)}
                  title="Show the papers and quotes"
                >
                  {code.label}
                </button>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {code.papers.length}
                </span>
              </li>
            ))}
            {list.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                {wanted
                  ? "No concept with these letters"
                  : view === "open"
                    ? "Every concept has its place"
                    : "Nothing was set aside"}
              </li>
            )}
          </ul>
          {picked.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {view === "open" ? (
                <>
                  <Button
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => setForm({ kind: "create", codes: picked })}
                  >
                    <Plus className="mr-1.5 h-4 w-4" />
                    New category from {picked.length}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => setForm({ kind: "discard", codes: picked })}
                  >
                    Set aside
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => step({ step: "open", codes: picked })}
                >
                  Back to the concepts to place
                </Button>
              )}
            </div>
          )}
        </section>

        <section aria-label="Categories" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">
              {plural(state.categories.length, "category", "categories")}
            </h2>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setForm({ kind: "create", codes: [] })}
            >
              <Plus className="mr-1.5 h-4 w-4" />
              Empty category
            </Button>
          </div>
          {state.categories.length === 0 && (
            <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
              No categories yet. Mark concepts that belong together and make a category of them.
            </p>
          )}
          {state.categories.map((category) => (
            <CategoryCard
              key={category.id}
              category={category}
              codes={state.codes.filter((c) => c.categoryId === category.id)}
              marked={marked}
              picked={picked}
              busy={busy !== null}
              canMerge={state.categories.length > 1}
              onToggle={toggle}
              onPlace={() => step({ step: "place", codes: picked, categoryId: category.id })}
              onForm={(kind) => setForm({ kind, category })}
              onSplit={(codes) => setForm({ kind: "create", codes })}
              onOpenCodes={(codes) => step({ step: "open", codes })}
              onShow={setShown}
            />
          ))}
          <Saturation steps={state.saturation} />
        </section>
      </div>

      {form && (
        <CategoryForm
          form={form}
          categories={state.categories}
          labels={new Map(state.codes.map((c) => [c.key, c.label]))}
          busy={busy !== null}
          onClose={() => setForm(null)}
          onStep={step}
        />
      )}
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{shown?.label}</DialogTitle>
            <DialogDescription>
              {shown && shown.spellings.length > 1
                ? `Also written ${shown.spellings.filter((s) => s !== shown.label).join(", ")}`
                : "The papers it comes from, with their words"}
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3 text-sm">
            {shown?.papers.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/studies/${studyId}/sources/${p.id}`}
                  target="_blank"
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {p.title}
                </Link>
                {p.quote && <q className="block italic text-muted-foreground">{p.quote}</q>}
                {p.quoteFound === false && (
                  <span className="text-xs text-amber-700">
                    These words are not in the text the model was given.
                  </span>
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      <Dialog open={history} onOpenChange={setHistory}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>History of this coding</DialogTitle>
            <DialogDescription>Steps that were undone are crossed out.</DialogDescription>
          </DialogHeader>
          {state.history.length > 0 ? (
            <ChangeList changes={state.history} />
          ) : (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** What a model suggests, grouped by category, to accept group by group or one by one. */
function Suggestions({
  codes,
  busy,
  onAccept,
  onDismiss,
}: {
  codes: CodingCode[];
  busy: boolean;
  onAccept: (codes: string[]) => void;
  onDismiss: (codes: string[]) => void;
}) {
  const groups = new Map<string, CodingCode[]>();
  for (const code of codes) {
    const name = code.suggestion!.name;
    groups.set(name, [...(groups.get(name) ?? []), code]);
  }
  return (
    <section
      aria-label="Suggestions"
      className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-4 dark:border-blue-900 dark:bg-blue-950/20"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-semibold">Suggested by a model.</span> Take what you agree with;
          nothing counts until you do.
        </p>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onDismiss(codes.map((c) => c.key))}
        >
          Dismiss all
        </Button>
      </div>
      {[...groups].map(([name, own]) => {
        const { isNew, definition } = own[0].suggestion!;
        const keys = own.map((c) => c.key);
        return (
          <div
            key={name}
            data-testid={`suggestion-${name}`}
            className="rounded-md border bg-background p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {name}
                  {isNew && (
                    <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-xs font-normal text-blue-800">
                      new category
                    </span>
                  )}
                </p>
                {definition && <p className="text-[13px] text-muted-foreground">{definition}</p>}
              </div>
              <Button size="sm" disabled={busy} onClick={() => onAccept(keys)}>
                <Check className="mr-1.5 h-4 w-4" />
                Take {own.length === 1 ? "it" : `all ${own.length}`}
              </Button>
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {own.map((code) => (
                <li
                  key={code.key}
                  title={code.suggestion!.reason ?? undefined}
                  className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2 pr-1 text-[13px]"
                >
                  {code.label}
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {code.papers.length}
                  </span>
                  <button
                    type="button"
                    aria-label={`Take ${code.label}`}
                    disabled={busy}
                    onClick={() => onAccept([code.key])}
                    className="rounded p-0.5 hover:bg-green-100"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Not ${code.label}`}
                    disabled={busy}
                    onClick={() => onDismiss([code.key])}
                    className="rounded p-0.5 hover:bg-red-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function CategoryCard({
  category,
  codes,
  marked,
  picked,
  busy,
  canMerge,
  onToggle,
  onPlace,
  onForm,
  onSplit,
  onOpenCodes,
  onShow,
}: {
  category: Category;
  codes: CodingCode[];
  marked: Set<string>;
  picked: string[];
  busy: boolean;
  canMerge: boolean;
  onToggle: (key: string) => void;
  onPlace: () => void;
  onForm: (kind: "edit" | "merge" | "remove") => void;
  onSplit: (codes: string[]) => void;
  onOpenCodes: (codes: string[]) => void;
  onShow: (code: CodingCode) => void;
}) {
  const own = codes.filter((c) => marked.has(c.key)).map((c) => c.key);
  const foreign = picked.filter((key) => !own.includes(key));
  return (
    <div data-testid={`category-${category.name}`} className="rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            {category.name}
            <span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground">
              {plural(category.papers, "paper")}
            </span>
          </p>
          <p className="text-[13px] text-muted-foreground">
            {category.description || (
              <button type="button" className="underline" onClick={() => onForm("edit")}>
                Write its definition
              </button>
            )}
          </p>
        </div>
        <div className="flex">
          {(
            [
              ["edit", "Change", Pencil],
              ["merge", "Merge", Merge],
              ["remove", "Remove", Trash2],
            ] as const
          ).map(([kind, label, Icon]) => (
            <Button
              key={kind}
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-label={`${label} ${category.name}`}
              title={label}
              disabled={busy || (kind === "merge" && !canMerge)}
              onClick={() => onForm(kind)}
            >
              <Icon className="h-4 w-4" />
            </Button>
          ))}
        </div>
      </div>
      {codes.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {codes.map((code) => (
            <li
              key={code.key}
              className={cn(
                "flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-0.5 text-[13px]",
                marked.has(code.key) && "border-primary bg-primary/10",
              )}
            >
              <input
                type="checkbox"
                aria-label={code.label}
                checked={marked.has(code.key)}
                onChange={() => onToggle(code.key)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <button type="button" onClick={() => onShow(code)} className="hover:underline">
                {code.label}
              </button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {code.papers.length}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(foreign.length > 0 || own.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {foreign.length > 0 && (
            <Button size="sm" disabled={busy} onClick={onPlace}>
              Put {foreign.length} here
            </Button>
          )}
          {own.length > 0 && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onSplit(own)}>
                Split {own.length} off
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpenCodes(own)}>
                Take {own.length} out
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const TITLES = {
  create: "New category",
  edit: "Change the category",
  merge: "Merge into another category",
  remove: "Remove the category",
  discard: "Set concepts aside",
};

function CategoryForm({
  form,
  categories,
  labels,
  busy,
  onClose,
  onStep,
}: {
  form: Form;
  categories: Category[];
  labels: Map<string, string>;
  busy: boolean;
  onClose: () => void;
  onStep: (step: CodingStep) => void;
}) {
  const category = "category" in form ? form.category : null;
  const codes = "codes" in form ? form.codes : [];
  const [name, setName] = useState(
    category?.name ?? (codes.length === 1 ? (labels.get(codes[0]) ?? "") : ""),
  );
  const [description, setDescription] = useState(category?.description ?? "");
  const others = categories.filter((c) => c.id !== category?.id);
  const [into, setInto] = useState(others[0]?.id ?? "");
  const [reason, setReason] = useState("");

  const submit = () => {
    const why = reason.trim() || null;
    if (form.kind === "create") {
      onStep({
        step: "create",
        name,
        description,
        reason: why,
        ...(codes.length > 0 && { codes }),
      });
    } else if (form.kind === "discard") {
      onStep({ step: "discard", codes, reason: why });
    } else if (form.kind === "edit") {
      onStep({ step: "edit", id: form.category.id, name, description, reason: why });
    } else if (form.kind === "merge") {
      onStep({ step: "merge", from: form.category.id, into, reason: why });
    } else {
      onStep({ step: "remove", id: form.category.id, reason: why });
    }
  };
  const named = form.kind === "create" || form.kind === "edit";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{TITLES[form.kind]}</DialogTitle>
          <DialogDescription>
            {form.kind === "remove"
              ? `The concepts in "${category!.name}" will wait for a place again.`
              : form.kind === "merge"
                ? `The concepts and papers of "${category!.name}" move into the other one.`
                : codes.length > 0
                  ? codes.map((c) => labels.get(c)).join(", ")
                  : "What the papers in it have in common."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {named && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="category-name">Name</Label>
                <Input
                  id="category-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="category-definition">Definition</Label>
                <Textarea
                  id="category-definition"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What belongs here, and what does not"
                />
              </div>
            </>
          )}
          {form.kind === "merge" && (
            <div className="space-y-1.5">
              <Label htmlFor="merge-into">Into</Label>
              <select
                id="merge-into"
                value={into}
                onChange={(e) => setInto(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {form.kind !== "create" && (
            <div className="space-y-1.5">
              <Label htmlFor="step-reason">Why (kept in the history)</Label>
              <Input id="step-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || (named && !name.trim())}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {form.kind === "merge"
                ? "Merge"
                : form.kind === "remove"
                  ? "Remove"
                  : form.kind === "discard"
                    ? "Set aside"
                    : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Whether further papers still bring new concepts: when they stop, the scheme is saturated. */
function Saturation({ steps }: { steps: CodingState["saturation"] }) {
  if (steps.length < 2) return null;
  const highest = Math.max(1, ...steps.map((s) => s.fresh));
  const last = steps[steps.length - 1];
  return (
    <figure className="rounded-lg border p-4">
      <figcaption className="text-sm">
        <span className="font-semibold">New concepts per ten papers.</span>{" "}
        <span className="text-muted-foreground">
          The latest papers brought {last.fresh}. When hardly any come, further papers will not
          change the scheme much.
        </span>
      </figcaption>
      <div className="mt-3 flex h-20 items-end gap-1" aria-hidden>
        {steps.map((s) => (
          <div
            key={s.papers}
            title={`Up to paper ${s.papers}: ${s.fresh} new`}
            className="flex h-full max-w-10 flex-1 flex-col justify-end text-center"
          >
            <span className="text-[10px] tabular-nums text-muted-foreground">{s.fresh}</span>
            <div
              className="min-h-px rounded-t-sm bg-primary/70"
              style={{ height: `${(s.fresh / highest) * 75}%` }}
            />
          </div>
        ))}
      </div>
    </figure>
  );
}
