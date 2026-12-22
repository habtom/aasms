"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getJson, sendJson } from "@/lib/client";
import type { CandidateList, ListQuery } from "@/lib/services/snowballing/candidates";
import type { SnowballingOverview } from "@/lib/services/snowballing/overview";
import { LEFT_OUT_WORDS, leftOutWords } from "@/lib/snowballing";
import { statusWords } from "@/lib/source-groups";
import { cn } from "@/lib/utils";
import { candidatesKey, snowballingKey } from "./keys";

type Paper = CandidateList["papers"][number];
type Round = SnowballingOverview["rounds"][number];
type State = ListQuery["state"];

const VIEWS: { state: State; label: string; count: (r: Round) => number }[] = [
  { state: "OPEN", label: "To look at", count: (r) => r.open },
  { state: "TAKEN", label: "Taken into the screening", count: (r) => r.taken },
  { state: "LEFT_OUT", label: "Left out", count: (r) => r.leftOut },
  { state: "KNOWN", label: "In the study already", count: (r) => r.known },
];

const languageName = (code: string) => {
  try {
    return new Intl.DisplayNames("en", { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
};
const typeName = (type: string) => type.replace(/-/g, " ");

/** The papers a round found, the likeliest first: leave out what does not belong, take the rest. */
export function Candidates({
  studyId,
  round,
  kinds,
  onTaken,
}: {
  studyId: string;
  round: Round;
  kinds: SnowballingOverview["kinds"];
  /** The papers are in the study now and wait for their screening */
  onTaken: (sourceIds: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>(round.open > 0 ? "OPEN" : "TAKEN");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<ListQuery["sort"]>("links");
  const [page, setPage] = useState(1);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("title");
  const [busy, setBusy] = useState(false);

  // A search starts once the typing pauses
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const url = `/api/studies/${studyId}/snowballing/${round.id}`;
  const { data, error } = useQuery({
    queryKey: [...candidatesKey(studyId, round.id), state, search, sort, page],
    queryFn: () =>
      getJson<CandidateList>(
        `${url}/candidates?${new URLSearchParams({ state, search, sort, page: String(page) })}`,
      ),
    placeholderData: keepPreviousData,
    meta: { shown: true },
  });
  const reload = () => queryClient.invalidateQueries({ queryKey: snowballingKey(studyId) });

  const change = async (body: object) => {
    setBusy(true);
    try {
      await sendJson("POST", `${url}/candidates`, body);
      setMarked(new Set());
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The change was not saved");
    } finally {
      setBusy(false);
    }
  };
  const take = async () => {
    setBusy(true);
    try {
      const { sourceIds } = await sendJson<{ sourceIds: string[] }>("POST", `${url}/take`);
      onTaken(sourceIds);
      await queryClient.invalidateQueries({ predicate: (q) => q.queryKey.includes(studyId) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The papers were not taken");
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string) =>
    setMarked((m) => {
      const next = new Set(m);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const views = VIEWS.filter((v) => v.count(round) > 0 || v.state === "OPEN");
  const editable = state === "OPEN" || state === "LEFT_OUT";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1">
        {views.map((v) => (
          <Button
            key={v.state}
            size="sm"
            variant={state === v.state ? "default" : "ghost"}
            onClick={() => {
              setState(v.state);
              setPage(1);
              setMarked(new Set());
            }}
          >
            {v.label} ({v.count(round)})
          </Button>
        ))}
      </div>
      {state === "OPEN" && round.open > 0 && kinds && (
        <Criteria kinds={kinds} busy={busy} onLeaveOut={change} />
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Input
          aria-label="Search the papers"
          placeholder="Search in title, venue and abstract"
          className="w-72"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <select
          aria-label="Order"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as ListQuery["sort"]);
            setPage(1);
          }}
          className="h-9 rounded-md border bg-background px-3"
        >
          <option value="links">Found through most papers first</option>
          <option value="cited">Most cited first</option>
          <option value="year">Newest first</option>
          <option value="title">By title</option>
        </select>
        {marked.size > 0 && (
          <span className="flex items-center gap-2">
            {marked.size} marked:
            {state === "OPEN" ? (
              <>
                <select
                  aria-label="Reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="h-9 rounded-md border bg-background px-2"
                >
                  {(["title", "type", "language", "year"] as const).map((r) => (
                    <option key={r} value={r}>
                      {LEFT_OUT_WORDS[r]}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => change({ action: "leave_out", ids: [...marked], reason })}
                >
                  Leave out
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => change({ action: "take_back", ids: [...marked] })}
              >
                Take back
              </Button>
            )}
          </span>
        )}
      </div>
      {error && !data ? (
        <p className="text-sm text-red-700">{error.message}</p>
      ) : !data ? (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      ) : data.papers.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          {search
            ? "No paper with these words"
            : state === "OPEN"
              ? "Every paper of this round has been gone through"
              : "None"}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="Papers of the round">
          {data.papers.map((paper) => (
            <CandidateRow
              key={paper.id}
              studyId={studyId}
              paper={paper}
              marked={marked.has(paper.id)}
              onToggle={editable ? () => toggle(paper.id) : null}
              busy={busy}
              onQuick={
                state === "OPEN"
                  ? () => change({ action: "leave_out", ids: [paper.id], reason: "title" })
                  : state === "LEFT_OUT"
                    ? () => change({ action: "take_back", ids: [paper.id] })
                    : null
              }
              quick={state === "OPEN" ? "leave" : "back"}
            />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {data && data.pages > 1 ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            Page {data.page} of {data.pages}
            <Button
              size="sm"
              variant="outline"
              disabled={page >= data.pages}
              onClick={() => setPage(page + 1)}
              aria-label="Next page"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <span />
        )}
        {round.open > 0 && (
          <Button onClick={take} disabled={busy}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Take {round.open === 1 ? "the paper" : `the ${round.open} papers`} into the screening
          </Button>
        )}
      </div>
    </div>
  );
}

/** Languages and kinds of publication among the open papers, each to be left out at once. */
function Criteria({
  kinds,
  busy,
  onLeaveOut,
}: {
  kinds: NonNullable<SnowballingOverview["kinds"]>;
  busy: boolean;
  onLeaveOut: (body: object) => void;
}) {
  const row = (
    label: string,
    by: "language" | "type",
    values: { value: string | null; papers: number }[],
    name: (value: string) => string,
  ) =>
    values.length > 1 && (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 w-20 text-muted-foreground">{label}</span>
        {values.map(({ value, papers }) =>
          value === null ? (
            <span key="none" className="px-2 text-muted-foreground">
              not known {papers}
            </span>
          ) : (
            <span key={value} className="flex items-center rounded-md border px-2 py-0.5">
              {name(value)}
              <span className="ml-1.5 tabular-nums text-muted-foreground">{papers}</span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Leave out ${name(value)}`}
                title={`Leave out these ${papers}`}
                onClick={() => onLeaveOut({ action: "leave_out", by, values: [value] })}
                className="-mr-1 ml-1 rounded p-0.5 hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ),
        )}
      </div>
    );
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
      <p>
        First the basic criteria, then the titles. A title alone is a weak reason: when in doubt,
        leave the paper to the screening, which reads the abstract.
      </p>
      {row("Language", "language", kinds.languages, languageName)}
      {row("Kind", "type", kinds.types, typeName)}
      {kinds.withoutAbstract > 0 && (
        <p className="text-muted-foreground">
          {kinds.withoutAbstract} {kinds.withoutAbstract === 1 ? "has" : "have"} no abstract in
          either index. The screening will mostly leave{" "}
          {kinds.withoutAbstract === 1 ? "it" : "them"} to you.
        </p>
      )}
    </div>
  );
}

function CandidateRow({
  studyId,
  paper,
  marked,
  onToggle,
  onQuick,
  quick,
  busy,
}: {
  studyId: string;
  paper: Paper;
  marked: boolean;
  onToggle: (() => void) | null;
  onQuick: (() => void) | null;
  quick: "leave" | "back";
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const cited = paper.through.filter((t) => t.direction === "BACKWARD").length;
  const cites = paper.through.length - cited;
  const authors =
    paper.authors.slice(0, 3).join(", ") + (paper.authors.length > 3 ? " et al." : "");
  return (
    <li className={cn("flex items-start gap-3 px-3 py-2.5 text-sm", marked && "bg-primary/5")}>
      {onToggle && (
        <input
          type="checkbox"
          aria-label={paper.title}
          checked={marked}
          onChange={onToggle}
          className="mt-1 h-4 w-4 shrink-0 accent-primary"
        />
      )}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex w-full items-start gap-1 text-left font-medium hover:underline"
        >
          <span className="flex-1">{paper.title}</span>
          <ChevronDown
            className={cn("mt-0.5 h-4 w-4 shrink-0 transition-transform", open && "rotate-180")}
          />
        </button>
        <p className="text-xs text-muted-foreground">
          {[
            authors,
            paper.year,
            paper.venue,
            paper.type && typeName(paper.type),
            paper.language && paper.language !== "en" && languageName(paper.language),
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
        <p className="text-xs text-muted-foreground">
          {[
            cited > 0 && `cited by ${cited} of the papers`,
            cites > 0 && `cites ${cites} of them`,
            !paper.abstract && "no abstract",
          ]
            .filter(Boolean)
            .join(", ")}
          {paper.reason && <span className="text-foreground"> {leftOutWords(paper.reason)}.</span>}
          {paper.source && (
            <Link
              href={`/studies/${studyId}/sources/${paper.sourceId}`}
              className="ml-1 text-foreground underline underline-offset-2"
            >
              {statusWords(paper.source)}
            </Link>
          )}
        </p>
        {open && (
          <div className="mt-2 space-y-3 border-l-2 pl-3">
            {paper.abstract && <p className="leading-relaxed">{paper.abstract}</p>}
            <ul className="space-y-2">
              {paper.through.map((t, i) => (
                <li key={i} className="text-[13px]">
                  <span className="text-muted-foreground">
                    {t.direction === "BACKWARD" ? "Cited by " : "Cites "}
                  </span>
                  {t.title}
                  {t.contexts.map((c, j) => (
                    <q key={j} className="mt-0.5 block italic text-muted-foreground">
                      {c}
                    </q>
                  ))}
                </li>
              ))}
            </ul>
            {paper.url && (
              <a
                href={paper.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-2"
              >
                Open the paper <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </div>
      {onQuick && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={onQuick}
          aria-label={quick === "leave" ? `Leave out: ${paper.title}` : `Take back: ${paper.title}`}
          title={quick === "leave" ? "Leave out by its title" : "Take back"}
          className="h-7 px-2 text-muted-foreground"
        >
          {quick === "leave" ? <X className="h-4 w-4" /> : <Undo2 className="h-4 w-4" />}
        </Button>
      )}
    </li>
  );
}
