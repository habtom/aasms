import { ExternalLink } from "lucide-react";
import { EvidenceQuote, MarkedText } from "@/components/source/analysis/evidence";
import type { QuoteMark } from "@/lib/quotes";
import { ANSWER_LABEL } from "@/lib/votes";
import { cn } from "@/lib/utils";
import type { PaperRecord, RecordCriterion } from "@/lib/services/screening/paper-record";

const ANSWER_STYLE = {
  yes: "bg-green-100 text-green-800",
  no: "bg-red-100 text-red-800",
  unclear: "bg-amber-100 text-amber-800",
  failed: "bg-gray-100 text-gray-600",
} as const;

export const PROVIDER_LABEL: Record<string, string> = {
  openai: "OpenAI",
  claude: "Claude",
  gemini: "Gemini",
};

/** Title, venue, year and abstract as a person reads them; the quotes marked if given. */
export function PaperText({
  paper,
  showQuotes = true,
  marks: given,
}: {
  paper: Pick<PaperRecord, "title" | "abstract" | "venue" | "year" | "doi" | "url"> & {
    criteria?: PaperRecord["criteria"];
  };
  /** Off while a person decides without seeing what the models said */
  showQuotes?: boolean;
  /** The quotes to mark, instead of those of the screening's votes */
  marks?: QuoteMark[];
}) {
  const link = paper.doi ? `https://doi.org/${paper.doi}` : paper.url;
  const marks = !showQuotes
    ? []
    : (given ??
      (paper.criteria ?? []).flatMap((c) =>
        c.votes.map((v) => ({ quote: v.quote, label: c.label })),
      ));
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-lg font-semibold leading-snug">
          <MarkedText text={paper.title} marks={marks} />
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {[paper.venue, paper.year].filter(Boolean).join(", ")}
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-2 inline-flex items-center gap-1 underline-offset-2 hover:underline"
            >
              {paper.doi ?? "Link"}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </p>
      </div>
      {paper.abstract ? (
        <p className="max-w-prose whitespace-pre-wrap text-[15px] leading-7">
          <MarkedText text={paper.abstract} marks={marks} />
        </p>
      ) : (
        <p className="text-sm italic text-muted-foreground">
          This record has no abstract. Decide on the title, or answer Uncertain.
        </p>
      )}
    </div>
  );
}

/** How the models answered one criterion, each with its reason and the words it quoted. */
function CriterionVotes({ criterion }: { criterion: RecordCriterion }) {
  const outcome = criterion.met === null ? "open" : criterion.met ? "met" : "not met";
  const against =
    criterion.met !== null && (criterion.type === "inclusion" ? !criterion.met : criterion.met);
  return (
    <div className="rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{criterion.label}</span>
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-xs",
            criterion.met === null
              ? "bg-amber-100 text-amber-800"
              : against
                ? "bg-red-100 text-red-800"
                : "bg-green-100 text-green-800",
          )}
        >
          {outcome}
        </span>
        <span className="line-clamp-1 flex-1 text-muted-foreground" title={criterion.text}>
          {criterion.text}
        </span>
      </div>
      {criterion.votes.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {criterion.votes.map((vote, i) => (
            <li key={i} className="text-sm">
              <span className="font-medium">{PROVIDER_LABEL[vote.provider] ?? vote.provider}</span>{" "}
              <span className={cn("rounded px-1.5 py-0.5 text-xs", ANSWER_STYLE[vote.answer])}>
                {ANSWER_LABEL[vote.answer]}
              </span>{" "}
              <span className="text-muted-foreground">{vote.error ?? vote.reasoning}</span>
              <EvidenceQuote quote={vote.quote} found={vote.quoteFound} />
            </li>
          ))}
        </ul>
      ) : (
        criterion.reasoning && (
          <p className="mt-2 text-sm text-muted-foreground">{criterion.reasoning}</p>
        )
      )}
    </div>
  );
}

/** The tool's verdict in plain words and every vote behind it. */
export function ToolView({ paper }: { paper: PaperRecord }) {
  return (
    <div className="space-y-2">
      {paper.sentence && <p className="text-sm leading-relaxed">{paper.sentence}</p>}
      {paper.criteria.map((criterion) => (
        <CriterionVotes key={`${criterion.type}-${criterion.label}`} criterion={criterion} />
      ))}
      {paper.criteria.length === 0 && (
        <p className="text-sm text-muted-foreground">The tool has not screened this paper.</p>
      )}
    </div>
  );
}
