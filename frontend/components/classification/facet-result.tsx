"use client";

import { useState } from "react";
import { AlertTriangle, Check, ChevronDown, Loader2, Pencil, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EvidenceQuote } from "@/components/source/analysis/evidence";
import { BASIS_WORDS, needsCheck, OUTCOME_WORDS, REVIEW_WORDS } from "@/lib/classification";
import { sendJson } from "@/lib/client";
import type { PaperFacet, PaperFacets } from "@/lib/services/classification/paper-facets";
import { cn } from "@/lib/utils";
import { AnswerForm, answerOf, missing, toRequest, type Answer } from "./answer-form";

/** The categories or concepts a paper has on a facet, or why it has none. */
export function Placement({ item }: { item: PaperFacet }) {
  const { facet, result, categoryIds, concepts } = item;
  if (!result) return <span className="text-sm text-muted-foreground">Not classified yet</span>;
  const categories = facet.categories.filter((c) => categoryIds.includes(c.id));
  return (
    <div className="space-y-1.5">
      {categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {categories.map((c) => (
            <Badge key={c.id} title={c.description ?? undefined} className="text-sm font-medium">
              {c.name}
            </Badge>
          ))}
        </div>
      )}
      {facet.concepts && concepts.length > 0 && (
        <ul className="space-y-1">
          {concepts.map((c) => (
            <li key={c.id} className="text-sm">
              <span className="font-medium">{c.keyword}</span>
              {c.isManual && <span className="text-muted-foreground"> (added by a person)</span>}
              {c.quote && <q className="ml-1.5 text-xs italic text-muted-foreground">{c.quote}</q>}
              {c.quoteFound === false && (
                <AlertTriangle
                  className="ml-1 inline h-3 w-3 text-amber-600"
                  aria-label="These words are not in the text the model was given"
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {categories.length === 0 && concepts.length === 0 && (
        <span className="text-sm font-medium first-letter:uppercase">
          {OUTCOME_WORDS[result.outcome]}
        </span>
      )}
      {result.suggestion && (
        <p className="text-sm text-muted-foreground">
          Missing in the scheme, says the model: “{result.suggestion}”
        </p>
      )}
    </div>
  );
}

const ANSWER_COLOR = {
  yes: "bg-green-100 text-green-800",
  no: "bg-muted text-muted-foreground",
  unclear: "bg-amber-100 text-amber-800",
};

/** How each model answered, and the conditions behind a research type. */
function Details({ item }: { item: PaperFacet }) {
  const { facet, result } = item;
  const answers = result?.details.answers ?? [];
  const conditions = result?.details.conditions ?? [];
  const [open, setOpen] = useState(false);
  if (answers.length < 2 && conditions.length === 0) return null;
  const name = (id: string) => facet.categories.find((c) => c.id === id)?.name ?? "?";
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        {conditions.length > 0 ? "The six answers behind it" : "How the models answered"}
      </button>
      {open && (
        <ul className="mt-2 space-y-2 border-l pl-3">
          {conditions.map((c) => (
            <li key={c.key} className="text-sm">
              <span className={cn("mr-1.5 rounded px-1.5 py-0.5 text-xs", ANSWER_COLOR[c.answer])}>
                {c.answer}
              </span>
              {c.question}
              <EvidenceQuote quote={c.quote} found={c.quoteFound} />
            </li>
          ))}
          {conditions.length === 0 &&
            answers.map((a, i) => (
              <li key={i} className="text-sm">
                <span className="font-medium">{a.model}</span>:{" "}
                {a.error ??
                  (a.categoryIds.length > 0
                    ? a.categoryIds.map(name).join(", ")
                    : a.keywords.length > 0
                      ? a.keywords.join(", ")
                      : OUTCOME_WORDS[a.outcome])}
                {a.reasoning && (
                  <span className="block text-[13px] text-muted-foreground">{a.reasoning}</span>
                )}
                <EvidenceQuote quote={a.quote} found={a.quoteFound} />
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

interface FacetResultProps {
  studyId: string;
  sourceId: string;
  item: PaperFacet;
  /** Called with the paper after a change */
  onChanged: (paper: PaperFacets) => void;
  /** The label of this facet's quote in the text */
  mark?: string;
}

/**
 * One facet of a paper: where it stands, on which words that rests, and what a person makes
 * of it. "Right" confirms the tool's answer, "Change" replaces it; later runs keep both.
 * Where the tool has no answer, a person gives one or says that the paper leaves it open.
 */
export function FacetResultCard({ studyId, sourceId, item, onChanged, mark }: FacetResultProps) {
  const { facet, result } = item;
  const [editing, setEditing] = useState<Answer | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const open = result ? needsCheck(result) : false;
  const answerable = facet.concepts || facet.categories.length > 0;
  const unclear = result?.outcome === "UNCLEAR";
  const noAnswer = !result || unclear || result.outcome === "FAILED";

  const send = async (body: object) => {
    setSaving(true);
    try {
      const paper = await sendJson<PaperFacets>(
        "PUT",
        `/api/studies/${studyId}/sources/${sourceId}/facets/${facet.id}`,
        body,
      );
      setEditing(null);
      onChanged(paper);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The change was not saved");
    } finally {
      setSaving(false);
    }
  };

  const edit = () => {
    setNote(result?.note ?? "");
    setEditing(answerOf(item));
  };
  const lacking = editing && missing(facet, editing);

  return (
    <section
      aria-label={facet.name}
      data-testid={`facet-${facet.name}`}
      className={cn("space-y-2.5 rounded-lg border p-4", open && "border-amber-300 bg-amber-50/40")}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="text-sm font-semibold">
          {facet.name}
          {mark && result?.quote && (
            <sup className="ml-1 text-[10px] font-semibold text-yellow-800">{mark}</sup>
          )}
        </h4>
        <span className="text-xs text-muted-foreground">
          {result?.isManual
            ? "Set by a person"
            : result?.checkedAt
              ? "Confirmed by a person"
              : result?.basis
                ? BASIS_WORDS[result.basis]
                : ""}
        </span>
      </div>

      {editing ? (
        <div className="space-y-3">
          <AnswerForm facet={facet} value={editing} onChange={setEditing} />
          <Textarea
            aria-label="Why"
            rows={2}
            placeholder="Why, if it is worth remembering"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={saving || Boolean(lacking)}
              onClick={() => send({ action: "set", ...toRequest(facet, editing), note })}
            >
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save
            </Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(null)}>
              Cancel
            </Button>
            {lacking && <span className="text-xs text-muted-foreground">{lacking}</span>}
          </div>
        </div>
      ) : (
        <>
          <Placement item={item} />
          {open && (
            <p className="flex items-start gap-1.5 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {REVIEW_WORDS[result!.review!] ?? "Please check"}
            </p>
          )}
          {result?.outdated && (
            <p className="text-xs text-muted-foreground">
              The facet was worded differently when this was answered.
            </p>
          )}
          <EvidenceQuote quote={result?.quote} found={result?.quoteFound} />
          {result?.reasoning && (
            <p className="text-[13px] leading-snug text-muted-foreground">{result.reasoning}</p>
          )}
          <Details item={item} />
          {result?.isManual && result.details.tool && (
            <p className="text-xs text-muted-foreground">
              The tool had said:{" "}
              {result.details.tool.categoryIds.length > 0
                ? result.details.tool.categoryIds
                    .map((id) => facet.categories.find((c) => c.id === id)?.name ?? "?")
                    .join(", ")
                : OUTCOME_WORDS[result.details.tool.outcome]}
            </p>
          )}
          {result?.note && <p className="text-sm">Note: {result.note}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {result && !result.isManual && !result.checkedAt && !noAnswer && (
              <Button
                size="sm"
                variant={open ? "default" : "outline"}
                disabled={saving}
                onClick={() => send({ action: "confirm" })}
              >
                <Check className="mr-1.5 h-4 w-4" />
                Right
              </Button>
            )}
            {answerable && (
              <Button
                size="sm"
                variant={open && noAnswer ? "default" : "outline"}
                disabled={saving}
                onClick={edit}
              >
                <Pencil className="mr-1.5 h-3.5 w-3.5" />
                {noAnswer ? "Answer" : "Change"}
              </Button>
            )}
            {unclear && !result.isManual && !result.checkedAt && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => send({ action: "confirm" })}
              >
                The paper does not say
              </Button>
            )}
            {(result?.isManual || result?.checkedAt) && (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => send({ action: "release" })}
                title="Later runs may answer this facet again"
              >
                <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                Back to the tool
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
