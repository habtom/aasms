"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CONDITIONS, RESEARCH_TYPE, researchType, type Conditions } from "@/lib/research-type";
import type { FacetView, PaperFacet } from "@/lib/services/classification/paper-facets";
import { cn } from "@/lib/utils";

export type PersonOutcome = "ASSIGNED" | "NONE_FITS" | "NOT_APPLICABLE" | "UNCLEAR";

/** What a person answers on a facet, while it is being filled in. */
export interface Answer {
  outcome: PersonOutcome | null;
  categoryIds: string[];
  /** Research type: the answers to its conditions; null when the type is chosen directly */
  conditions: Record<string, boolean | null> | null;
  concepts: { id?: string; keyword: string; quote: string | null }[];
}

export const emptyAnswer = (facet: FacetView): Answer => ({
  outcome: null,
  categoryIds: [],
  conditions: facet.standardKey === RESEARCH_TYPE ? {} : null,
  concepts: [],
});

/** The answer that stands now, to start a correction from. */
export function answerOf({ facet, result, categoryIds, concepts }: PaperFacet): Answer {
  const outcome = !result || result.outcome === "FAILED" ? null : result.outcome;
  const known =
    result?.details.personConditions ??
    Object.fromEntries(
      (result?.details.conditions ?? []).map((c) => [
        c.key,
        c.answer === "unclear" ? null : c.answer === "yes",
      ]),
    );
  return {
    outcome,
    categoryIds,
    conditions: facet.standardKey === RESEARCH_TYPE ? (known as Record<string, boolean>) : null,
    concepts: concepts.map((c) => ({ id: c.id, keyword: c.keyword, quote: c.quote })),
  };
}

/** Why an answer cannot be saved yet; null when it can. */
export function missing(facet: FacetView, answer: Answer, categoriesOnly = false): string | null {
  if (facet.concepts && !categoriesOnly) return null;
  if (answer.conditions) {
    return Object.values(answer.conditions).some((v) => v !== null && v !== undefined)
      ? null
      : "Answer the questions";
  }
  if (answer.outcome === null) return "Choose an answer";
  return answer.outcome === "ASSIGNED" && answer.categoryIds.length === 0
    ? "Choose a category"
    : null;
}

/** The answer as the server takes it. */
export const toRequest = (facet: FacetView, answer: Answer) => ({
  outcome: (answer.outcome ??
    (answer.conditions || answer.concepts.length > 0
      ? "ASSIGNED"
      : "NOT_APPLICABLE")) as PersonOutcome,
  categoryIds: answer.categoryIds,
  ...(answer.conditions && { conditions: answer.conditions }),
  ...(facet.concepts && {
    concepts: answer.concepts.map((c) => ({ id: c.id, keyword: c.keyword, quote: c.quote })),
  }),
});

interface FormProps {
  facet: FacetView;
  value: Answer;
  onChange: (value: Answer) => void;
  /** Choose categories even where the facet collects concepts (classifying a second time) */
  categoriesOnly?: boolean;
}

/** How a person says where a paper stands on a facet. */
export function AnswerForm({ facet, value, onChange, categoriesOnly = false }: FormProps) {
  if (facet.concepts && !categoriesOnly) return <ConceptList value={value} onChange={onChange} />;
  if (value.conditions) return <ConditionList facet={facet} value={value} onChange={onChange} />;
  return <CategoryList facet={facet} value={value} onChange={onChange} />;
}

function Choice({
  type,
  name,
  checked,
  onChange,
  label,
  text,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  text?: string | null;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted/60",
        checked && "border-primary bg-primary/5",
      )}
    >
      <input
        type={type}
        name={name}
        checked={checked}
        onChange={onChange}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
      />
      <span>
        <span className="font-medium">{label}</span>
        {text && <span className="block text-[13px] text-muted-foreground">{text}</span>}
      </span>
    </label>
  );
}

const SPECIAL: { outcome: PersonOutcome; label: string; text: string }[] = [
  {
    outcome: "NONE_FITS",
    label: "No category fits",
    text: "The paper says something here, but the scheme has no place for it.",
  },
  {
    outcome: "NOT_APPLICABLE",
    label: "Does not apply",
    text: "The question makes no sense for it.",
  },
  { outcome: "UNCLEAR", label: "Unclear", text: "The paper does not say." },
];

function CategoryList({ facet, value, onChange }: FormProps) {
  const type = facet.multiple ? "checkbox" : "radio";
  const toggle = (id: string) => {
    const has = value.categoryIds.includes(id);
    const categoryIds =
      type === "radio"
        ? [id]
        : has
          ? value.categoryIds.filter((c) => c !== id)
          : [...value.categoryIds, id];
    onChange({ ...value, outcome: categoryIds.length > 0 ? "ASSIGNED" : null, categoryIds });
  };
  return (
    <div className="space-y-1.5" role="group" aria-label={facet.name}>
      {type === "checkbox" && (
        <p className="text-xs text-muted-foreground">Choose every one that applies.</p>
      )}
      {facet.categories.map((c) => (
        <Choice
          key={c.id}
          type={type}
          name={`facet-${facet.id}`}
          checked={value.categoryIds.includes(c.id)}
          onChange={() => toggle(c.id)}
          label={c.name}
          text={c.description}
        />
      ))}
      {SPECIAL.filter((s) => s.outcome !== "NOT_APPLICABLE" || !facet.required).map((s) => (
        <Choice
          key={s.outcome}
          type={type}
          name={`facet-${facet.id}`}
          checked={value.outcome === s.outcome}
          onChange={() => onChange({ ...value, outcome: s.outcome, categoryIds: [] })}
          label={s.label}
          text={s.text}
        />
      ))}
    </div>
  );
}

const CONDITION_ANSWERS = [
  { value: true, label: "Yes" },
  { value: false, label: "No" },
  { value: null, label: "Can't tell" },
];

function ConditionList({ facet, value, onChange }: FormProps) {
  const conditions = value.conditions ?? {};
  const { type, possible } = researchType(conditions as Conditions);
  const nameOf = (key: string) => facet.categories.find((c) => c.standardKey === key)?.name ?? key;
  const answered = CONDITIONS.some((c) => typeof conditions[c.key] === "boolean");
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        The type follows from these six questions by the decision table of Petersen et al. (2015).
      </p>
      {CONDITIONS.map((c) => (
        <fieldset key={c.key} className="rounded-md border px-3 py-2">
          <legend className="sr-only">{c.label}</legend>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-40 flex-1 text-sm">
              <span className="font-medium">{c.label}</span>
              <span className="block text-[13px] text-muted-foreground">{c.text}</span>
            </p>
            <div className="flex gap-1">
              {CONDITION_ANSWERS.map((a) => {
                const chosen = c.key in conditions && conditions[c.key] === a.value;
                return (
                  <Button
                    key={a.label}
                    type="button"
                    size="sm"
                    variant={chosen ? "default" : "outline"}
                    aria-pressed={chosen}
                    className="h-7 px-2 text-xs"
                    onClick={() =>
                      onChange({
                        ...value,
                        outcome: "ASSIGNED",
                        conditions: { ...conditions, [c.key]: a.value },
                      })
                    }
                  >
                    {a.label}
                  </Button>
                );
              })}
            </div>
          </div>
        </fieldset>
      ))}
      {answered && (
        <p className="text-sm" data-testid="research-type">
          {type ? (
            <>
              This makes it <span className="font-semibold">{nameOf(type)}</span>.
            </>
          ) : possible.length > 0 ? (
            `Still possible: ${possible.map(nameOf).join(", ")}.`
          ) : (
            "No type fits these answers."
          )}
        </p>
      )}
      <button
        type="button"
        className="text-xs text-muted-foreground underline underline-offset-2"
        onClick={() => onChange({ ...value, conditions: null })}
      >
        Choose the type directly
      </button>
    </div>
  );
}

function ConceptList({ value, onChange }: Pick<FormProps, "value" | "onChange">) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const keyword = draft.trim();
    if (!keyword) return;
    onChange({
      ...value,
      outcome: "ASSIGNED",
      concepts: [...value.concepts, { keyword, quote: null }],
    });
    setDraft("");
  };
  return (
    <div className="space-y-2">
      {value.concepts.length === 0 && (
        <p className="text-sm text-muted-foreground">No concepts: the facet does not apply.</p>
      )}
      <ul className="space-y-1.5">
        {value.concepts.map((concept, i) => (
          <li key={concept.id ?? `new-${i}`} className="flex items-start gap-2">
            <div className="flex-1">
              <Input
                aria-label={`Concept ${i + 1}`}
                value={concept.keyword}
                onChange={(e) =>
                  onChange({
                    ...value,
                    concepts: value.concepts.map((c, j) =>
                      j === i ? { ...c, keyword: e.target.value } : c,
                    ),
                  })
                }
                className="h-8"
              />
              {concept.quote && (
                <q className="mt-0.5 block text-xs italic text-muted-foreground">{concept.quote}</q>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Remove ${concept.keyword}`}
              onClick={() => {
                const concepts = value.concepts.filter((_, j) => j !== i);
                onChange({
                  ...value,
                  outcome: concepts.length > 0 ? "ASSIGNED" : "NOT_APPLICABLE",
                  concepts,
                });
              }}
            >
              <X className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input
          aria-label="Another concept"
          placeholder="Another concept, in the paper's words"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
          className="h-8"
        />
        <Button type="button" variant="outline" size="sm" className="h-8" onClick={add}>
          <Plus className="mr-1 h-4 w-4" />
          Add
        </Button>
      </div>
    </div>
  );
}
