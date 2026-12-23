"use client";

import Link from "next/link";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TextSearch } from "@/hooks/use-text-search";
import { saidBy } from "@/lib/client";
import type { TextRemark } from "@/lib/services/texts/overview";
import { plural } from "@/lib/utils";

/** A search as one would type it. */
const Example = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-muted px-1 py-0.5 text-[0.85em] text-foreground">{children}</code>
);

/** Papers whose text the search cannot see, or sees in part, each with the reason. */
function Remarks({
  studyId,
  says,
  papers,
}: {
  studyId: string;
  says: string;
  papers: TextRemark[];
}) {
  if (papers.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer">{says}</summary>
      <ul className="mt-1 space-y-0.5 pl-4">
        {papers.map((paper) => (
          <li key={paper.id}>
            <Link
              href={`/studies/${studyId}/sources/${paper.id}`}
              className="underline-offset-2 hover:underline"
            >
              {paper.title}
            </Link>
            : {paper.why}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Under the search of the texts: how many papers it found, what of the query it did not
 * search for, and how much of the study's texts it can see at all. A search that misses
 * texts says so, since nobody would notice what it did not find.
 */
export function TextSearchStatus({
  studyId,
  search,
  shown,
  among,
  inOrder,
}: {
  studyId: string;
  search: TextSearch;
  /** Papers in the table, of those in the tab */
  shown: number;
  among: number;
  /** The table is in the order of the search: no column sorts it */
  inOrder: boolean;
}) {
  const { overview, answer, read } = search;
  const ignored = answer?.ignored ?? [];
  const joiner = ignored.some((word) => /^(or|and)$/i.test(word));
  const nothingLeft = search.active && answer && answer.papers === null;

  return (
    <div
      data-testid="text-search-status"
      className="mb-4 space-y-1.5 rounded-lg border bg-muted/30 px-4 py-3 text-sm text-muted-foreground"
    >
      <p>
        Searches the text of every paper and its record, for words in any of their forms:{" "}
        <Example>plans</Example> finds planning. <Example>&quot;task network&quot;</Example> finds
        the words next to each other, <Example>planner OR scheduler</Example> either word,{" "}
        <Example>plan*</Example> every ending (planner too), and <Example>-survey</Example> leaves
        out the papers that have the word.
      </p>

      {search.error ? (
        <p role="alert" className="text-destructive">
          {saidBy(search.error)}
        </p>
      ) : !search.active ? null : nothingLeft ? (
        <p className="text-foreground">Nothing of this is searched for, so every paper is shown.</p>
      ) : search.found ? (
        <p
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-foreground"
          data-testid="text-search-found"
        >
          {search.searching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>
            Found in {shown} of {plural(among, "paper")}
            {answer?.marks && inOrder && shown > 1
              ? ", those with the words on most pages first."
              : "."}
          </span>
          {shown > 0 && (
            <a
              href={`/api/studies/${studyId}/texts/search?download=1&q=${encodeURIComponent(search.q)}`}
              className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              title="Every paper of the study that the search finds, with the pages and the passages, as a CSV file"
            >
              <Download className="h-3.5 w-3.5" />
              Download what the search finds in the whole study
            </a>
          )}
        </p>
      ) : (
        <p className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching
        </p>
      )}
      {search.active && ignored.length > 0 && (
        <p data-testid="text-search-ignored">
          Not searched for, being too common or no word: {ignored.join(", ")}.
          {joiner && " Write OR in capitals to join alternatives."}
        </p>
      )}

      {search.overviewError ? (
        <p role="alert" className="text-destructive">
          How many texts can be searched is not known: {saidBy(search.overviewError)}
        </p>
      ) : overview ? (
        <div className="space-y-1" data-testid="text-search-texts">
          <p>
            The search reads the text of {plural(overview.read, "paper")}
            {overview.withoutFile > 0 &&
              `; ${plural(overview.withoutFile, "paper has", "papers have")} no PDF or page stored, and only ${overview.withoutFile === 1 ? "its" : "their"} record is searched`}
            .
          </p>
          {overview.toRead > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-foreground">
              {overview.running || read.pending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {plural(overview.toRead, "text is", "texts are")} still being read: the search
                  does not see {overview.toRead === 1 ? "it" : "them"} yet.
                </>
              ) : (
                <>
                  {plural(overview.toRead, "stored text is", "stored texts are")} not read yet, so
                  the search does not see {overview.toRead === 1 ? "it" : "them"}.
                  <Button size="sm" variant="outline" onClick={() => read.start()}>
                    Read {overview.toRead === 1 ? "it" : "them"} now
                  </Button>
                </>
              )}
            </p>
          )}
          {read.error ? (
            <p role="alert" className="text-destructive">
              {saidBy(read.error)}
            </p>
          ) : null}
          <Remarks
            studyId={studyId}
            says={`${plural(overview.withoutText.length, "stored file holds", "stored files hold")} no text that could be searched`}
            papers={overview.withoutText}
          />
          {overview.withoutText.length > 0 && !overview.running && (
            <p>
              <Button
                size="sm"
                variant="link"
                className="h-auto p-0"
                disabled={read.pending}
                onClick={() => read.start(true)}
              >
                Read {overview.withoutText.length === 1 ? "this file" : "these files"} again
              </Button>{" "}
              (after a file was put back, for example)
            </p>
          )}
          <Remarks
            studyId={studyId}
            says={`${plural(overview.incomplete.length, "file is", "files are")} longer than the search keeps`}
            papers={overview.incomplete}
          />
        </div>
      ) : null}
    </div>
  );
}
