"use client";

import { createContext, useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { getData, saidBy } from "@/lib/client";
import type { VoteDetail } from "./types";

/** The paper whose votes are shown; without it a vote cannot look up its reply. */
export const VotedPaper = createContext<{ studyId: string; sourceId: string } | null>(null);

/** A stored vote, as GET .../analysis/votes gives it. */
export interface StoredVote {
  stage: string;
  criterionType: string;
  criterionIndex: number;
  provider: string;
  reasoning: string | null;
  error: string | null;
  reply: string | null;
  createdAt: string;
}

/**
 * The stored vote behind a vote that is shown: of this criterion and provider, and the one
 * that says the same. A paper has such a vote of its title and abstract and one of its full
 * text; the newest one is shown, so that is the one to take when both say the same.
 */
export function storedVoteOf(
  stored: StoredVote[],
  at: { type: "inclusion" | "exclusion"; index: number },
  vote: Pick<VoteDetail, "provider" | "reasoning" | "error">,
): StoredVote | null {
  const own = stored
    .filter(
      (v) =>
        v.criterionType.toLowerCase() === at.type &&
        v.criterionIndex === at.index &&
        v.provider === vote.provider,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const same = (v: StoredVote) =>
    (v.reasoning ?? "") === (vote.reasoning ?? "") && (v.error ?? "") === (vote.error ?? "");
  return own.find(same) ?? own[0] ?? null;
}

interface At {
  type: "inclusion" | "exclusion";
  index: number;
}

/**
 * What the model wrote, before the tool read a vote from it. It is loaded when asked for:
 * replies are stored with the votes, not with what the page has loaded. Outside the page of
 * a paper (no VotedPaper around it) there is nothing to look up, and nothing is shown.
 */
export function ReplyAsItCame({ vote, at }: { vote: VoteDetail; at: At }) {
  const paper = useContext(VotedPaper);
  return paper ? <Reply paper={paper} vote={vote} at={at} /> : null;
}

function Reply({
  paper,
  vote,
  at,
}: {
  paper: { studyId: string; sourceId: string };
  vote: VoteDetail;
  at: At;
}) {
  const [open, setOpen] = useState(false);
  const votes = useQuery({
    queryKey: ["stored-votes", paper.studyId, paper.sourceId],
    queryFn: () =>
      getData<{ votes: StoredVote[] }>(
        `/api/studies/${paper.studyId}/sources/${paper.sourceId}/analysis/votes`,
      ),
    enabled: open,
    // Shown here, where it was asked for
    meta: { shown: true },
  });

  const stored = votes.data ? storedVoteOf(votes.data.votes, at, vote) : null;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        The reply as it came
      </button>
      {open && (
        <div className="mt-1" data-testid="reply-as-it-came">
          {votes.isLoading ? (
            <p className="text-xs text-muted-foreground">Loading...</p>
          ) : votes.isError ? (
            <p className="text-xs text-red-600">{saidBy(votes.error)}</p>
          ) : stored?.reply ? (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border bg-background p-2 text-xs">
              {stored.reply}
            </pre>
          ) : (
            <p className="text-xs text-muted-foreground">
              No reply is on record for this vote: it was cast before replies were kept, or the
              model sent nothing.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
