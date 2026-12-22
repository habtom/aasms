import { AlertTriangle, Quote } from "lucide-react";
import { markQuotes, type QuoteMark } from "@/lib/quotes";
import type { AnalysisData, CriterionEval } from "./types";
import { criterionName } from "@/lib/plain-verdict";

/** The words of the paper a vote rests on, with a warning when they are not in its text. */
export function EvidenceQuote({ quote, found }: { quote?: string | null; found?: boolean | null }) {
  if (!quote) return null;
  return (
    <div className="mt-2 text-xs">
      <p className="flex gap-1.5 text-foreground/80">
        <Quote className="h-3 w-3 shrink-0 mt-0.5 opacity-60" aria-hidden />
        <q className="italic">{quote}</q>
      </p>
      {found === false && (
        <p className="mt-1 flex items-center gap-1 text-amber-700" data-testid="quote-not-found">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
          These words are not in the text the model was given.
        </p>
      )}
    </div>
  );
}

/** A text with the quoted stretches marked and labelled with their criteria. */
export function MarkedText({ text, marks }: { text: string; marks: QuoteMark[] }) {
  return (
    <>
      {markQuotes(text, marks).map((segment, i) =>
        segment.labels.length === 0 ? (
          <span key={i}>{segment.text}</span>
        ) : (
          <mark
            key={i}
            className="rounded-sm bg-yellow-100 text-foreground px-0.5"
            title={`Quoted for ${segment.labels.join(", ")}`}
          >
            {segment.text}
            <sup className="ml-0.5 text-[9px] font-semibold text-yellow-800 select-none">
              {segment.labels.join(", ")}
            </sup>
          </mark>
        ),
      )}
    </>
  );
}

/** The quotes of a stored analysis, each with the short name of its criterion (I1, E2). */
export function quoteMarks(
  analysis: Pick<AnalysisData, "inclusionCriteria" | "exclusionCriteria"> | null | undefined,
): QuoteMark[] {
  const of = (criteria: CriterionEval[] | undefined, kind: "I" | "E") =>
    (criteria ?? []).flatMap((criterion, i) => {
      const label = criterionName(criterion.criterion, kind, i).label;
      const details = (criterion.votingDetails ??
        (criterion as { voting_details?: CriterionEval["votingDetails"] }).voting_details) as
        | { votes?: { quote?: string | null }[] }
        | null
        | undefined;
      const quotes = [criterion.quote, ...(details?.votes ?? []).map((vote) => vote.quote)];
      return quotes.filter(Boolean).map((quote) => ({ quote, label }));
    });
  return [...of(analysis?.inclusionCriteria, "I"), ...of(analysis?.exclusionCriteria, "E")];
}
