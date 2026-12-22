"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { PaperText, ToolView } from "@/components/screening/paper-reading";
import { getJson, saidBy } from "@/lib/client";
import type { HumanDecision } from "@/lib/evaluation";
import type { PaperRecord } from "@/lib/services/screening/paper-record";
import type { ReadingCriterion } from "@/lib/services/reading/reading-service";
import { DECISION_WORD, nextOpen, timeLeft, type ReadingPaper } from "@/lib/reading";
import { cn } from "@/lib/utils";

export interface DeskDecision {
  decision: HumanDecision;
  reason: string | null;
  note: string | null;
  seconds: number;
}

interface ReadingDeskProps {
  studyId: string;
  papers: ReadingPaper[];
  /** The paper to show first; otherwise the first without a decision */
  startWith?: string | null;
  criteria: ReadingCriterion[];
  /** Whether the tool's verdict and votes may show; without it they are not even loaded */
  showTool: boolean;
  onDecide: (paper: ReadingPaper, decision: DeskDecision) => Promise<void>;
  /** Shown above the decision, e.g. what two reviewers said */
  aside?: (paper: ReadingPaper) => React.ReactNode;
  /** Shown when every paper has a decision */
  finished: React.ReactNode;
}

// Pauses count at most this long: a coffee is not reading time
const MAX_SECONDS = 600;

/** The key that stands for a criterion: 1 to 9 in their order. */
const keyOf = (index: number) => (index < 9 ? String(index + 1) : null);

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border bg-background px-1 font-sans text-[11px] text-muted-foreground">
      {children}
    </kbd>
  );
}

function CriterionText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 160;
  return (
    <span className="block text-[13px] leading-snug text-muted-foreground">
      <span className={cn(!open && long && "line-clamp-2")}>{text}</span>
      {long && (
        <span
          role="button"
          tabIndex={0}
          className="text-foreground underline underline-offset-2"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          {open ? "Shorten" : "Read all"}
        </span>
      )}
    </span>
  );
}

/**
 * One paper at a time: title and abstract on the left, the decision on the right. Every
 * decision is saved at once and leads to the next open paper. Keys: I include, U
 * uncertain, 1 to 9 exclude on that criterion, 0 exclude for another reason, N note,
 * arrows back and forth.
 */
export function ReadingDesk({
  studyId,
  papers: initial,
  startWith,
  criteria,
  showTool,
  onDecide,
  aside,
  finished,
}: ReadingDeskProps) {
  const queryClient = useQueryClient();
  const [papers, setPapers] = useState(initial);
  const asked = startWith ? initial.findIndex((p) => p.id === startWith) : -1;
  const [index, setIndex] = useState(() => (asked >= 0 ? asked : (nextOpen(initial) ?? 0)));
  const [done, setDone] = useState(() => asked < 0 && nextOpen(initial) === null);
  const [saving, setSaving] = useState(false);
  const paper = papers[index];
  // Notes typed and not saved yet, by paper: looking at another paper does not lose them
  const [typed, setTyped] = useState<Record<string, string>>({});
  const note = typed[paper?.id] ?? paper?.note ?? "";
  const saved = (id: string) =>
    setTyped((notes) => Object.fromEntries(Object.entries(notes).filter(([key]) => key !== id)));
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const startedAt = useRef(0);

  const recordOptions = useCallback(
    (id: string) => ({
      queryKey: ["screening-record", studyId, id, showTool ? null : "blind"],
      queryFn: () =>
        getJson<PaperRecord>(
          `/api/studies/${studyId}/sources/${id}/screening-record${showTool ? "" : "?blind=1"}`,
        ),
      staleTime: 5 * 60_000,
      meta: { shown: true },
    }),
    [studyId, showTool],
  );
  const { data: record, error } = useQuery({
    ...recordOptions(paper?.id ?? ""),
    enabled: Boolean(paper),
  });

  // The clock starts when the paper shows, and the next one loads in the meantime
  useEffect(() => {
    if (!record || record.id !== paper?.id) return;
    startedAt.current = Date.now();
    const next = nextOpen(papers, index);
    if (next !== null && next !== index) queryClient.prefetchQuery(recordOptions(papers[next].id));
    // papers changes with every decision, which must not restart the clock
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, paper?.id]);

  // A note changed after the decision is saved when the reader goes on
  const keepNote = useCallback(async () => {
    const text = note.trim() || null;
    if (!paper?.decision || text === (paper.note || null)) return;
    const { id, decision, reason } = paper;
    try {
      await onDecide(paper, { decision, reason, note: text, seconds: 0 });
      setPapers((list) => list.map((p) => (p.id === id ? { ...p, note: text } : p)));
      saved(id);
    } catch (e) {
      toast.error(`The note was not saved. ${saidBy(e)}`);
    }
  }, [paper, note, onDecide]);

  const go = useCallback(
    (to: number) => {
      if (to < 0 || to >= papers.length) return;
      if (!done) void keepNote();
      setDone(false);
      setIndex(to);
      window.scrollTo({ top: 0 });
    },
    [papers.length, done, keepNote],
  );

  const decide = useCallback(
    async (decision: HumanDecision, reason: string | null = null) => {
      if (!paper || saving || done || record?.id !== paper.id) return;
      if (decision === "EXCLUDE" && !reason && !note.trim()) {
        toast.info("Write the reason in the note, then exclude the paper.");
        noteRef.current?.focus();
        return;
      }
      const seconds = Math.min(MAX_SECONDS, (Date.now() - startedAt.current) / 1000);
      setSaving(true);
      try {
        await onDecide(paper, { decision, reason, note: note.trim() || null, seconds });
        const updated = papers.map((p, i) =>
          i === index
            ? {
                ...p,
                decision,
                reason,
                note: note.trim() || null,
                seconds: (p.seconds ?? 0) + seconds,
              }
            : p,
        );
        setPapers(updated);
        saved(paper.id);
        const next = nextOpen(updated, index);
        if (next === null) setDone(true);
        else setIndex(next);
      } catch (e) {
        toast.error(`The decision was not saved. ${saidBy(e)}`);
      } finally {
        setSaving(false);
      }
    },
    [paper, saving, done, record?.id, note, onDecide, papers, index],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") {
        if (e.key === "Escape") target.blur();
        return;
      }
      const key = e.key.toLowerCase();
      const criterion = criteria.findIndex((_, i) => keyOf(i) === key);
      const action = done
        ? key === "arrowleft"
          ? () => go(index)
          : null
        : key === "i"
          ? () => decide("INCLUDE")
          : key === "u"
            ? () => decide("UNCERTAIN")
            : key === "0"
              ? () => decide("EXCLUDE")
              : criterion >= 0
                ? () => decide("EXCLUDE", criteria[criterion].label)
                : key === "n"
                  ? () => noteRef.current?.focus()
                  : key === "arrowleft"
                    ? () => go(index - 1)
                    : key === "arrowright"
                      ? () => go(index + 1)
                      : null;
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [criteria, decide, done, go, index]);

  const decided = papers.filter((p) => p.decision).length;
  const left = useMemo(() => timeLeft(papers), [papers]);
  if (!paper) return <p className="text-sm text-muted-foreground">No papers to read.</p>;

  const isChosen = (decision: HumanDecision, reason: string | null = null) =>
    paper.decision === decision && (decision !== "EXCLUDE" || paper.reason === reason);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <Progress value={(decided / papers.length) * 100} className="h-2 min-w-40 flex-1" />
        <span className="text-sm tabular-nums text-muted-foreground" data-testid="reading-progress">
          {decided} of {papers.length} decided{left && `, ${left}`}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={index === 0 && !done}
            onClick={() => go(done ? index : index - 1)}
          >
            <ChevronLeft className="h-4 w-4" />
            Back
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={done || index === papers.length - 1}
            onClick={() => go(index + 1)}
          >
            {paper.decision ? "Next" : "Skip"}
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {done ? (
        finished
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-6">
            <p className="text-xs text-muted-foreground">
              Paper {index + 1} of {papers.length}
            </p>
            {error && !record ? (
              <p className="text-sm text-red-700">{error.message}</p>
            ) : !record || record.id !== paper.id ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            ) : (
              <>
                <PaperText paper={record} showQuotes={showTool} />
                {record.keywords.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Keywords: {record.keywords.join(", ")}
                  </p>
                )}
                {record.hasPdf && (
                  <a
                    href={`/api/studies/${studyId}/sources/${record.id}/content`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm underline underline-offset-2"
                  >
                    <FileText className="h-4 w-4" />
                    Open the PDF
                  </a>
                )}
                {showTool && (
                  <div className="space-y-2 border-t pt-4">
                    <h4 className="text-sm font-semibold">
                      What the tool said{record.onFullText && " after reading the full text"}
                    </h4>
                    <ToolView paper={record} />
                  </div>
                )}
              </>
            )}
          </div>

          <div className="space-y-4 lg:sticky lg:top-4">
            {aside?.(paper)}
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant={isChosen("INCLUDE") ? "default" : "outline"}
                disabled={saving}
                onClick={() => decide("INCLUDE")}
                className="justify-between"
              >
                Include <Key>I</Key>
              </Button>
              <Button
                variant={isChosen("UNCERTAIN") ? "default" : "outline"}
                disabled={saving}
                onClick={() => decide("UNCERTAIN")}
                className="justify-between"
              >
                Uncertain <Key>U</Key>
              </Button>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Exclude, because it</p>
              {criteria.map((criterion, i) => (
                <button
                  key={criterion.label}
                  type="button"
                  disabled={saving}
                  onClick={() => decide("EXCLUDE", criterion.label)}
                  data-testid={`exclude-${criterion.label}`}
                  className={cn(
                    "w-full rounded-md border p-3 text-left transition-colors hover:border-red-300 hover:bg-red-50 disabled:opacity-60 dark:hover:bg-red-950/30",
                    isChosen("EXCLUDE", criterion.label) &&
                      "border-red-400 bg-red-50 dark:bg-red-950/40",
                  )}
                >
                  <span className="mb-1 flex items-center justify-between text-sm font-medium">
                    {criterion.type === "inclusion" ? "does not meet" : "meets"} {criterion.label}
                    {keyOf(i) && <Key>{keyOf(i)}</Key>}
                  </span>
                  <CriterionText text={criterion.text} />
                </button>
              ))}
              <Button
                variant={isChosen("EXCLUDE", null) ? "default" : "outline"}
                size="sm"
                disabled={saving}
                onClick={() => decide("EXCLUDE")}
                className="w-full justify-between font-normal"
              >
                is out for another reason, in the note <Key>0</Key>
              </Button>
            </div>
            <div className="space-y-1">
              <label htmlFor="reading-note" className="flex items-center gap-2 text-sm">
                Note <Key>N</Key>
              </label>
              <Textarea
                id="reading-note"
                ref={noteRef}
                rows={2}
                value={note}
                onChange={(e) => {
                  const text = e.target.value;
                  setTyped((notes) => ({ ...notes, [paper.id]: text }));
                }}
                placeholder="Saved with your decision"
              />
            </div>
            {paper.decision && (
              <p className="text-xs text-muted-foreground">
                Your decision: {DECISION_WORD[paper.decision]}
                {paper.reason && ` (${paper.reason})`}. Choose again to change it.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
