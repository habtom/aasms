/**
 * One model's vote on one criterion, as stored: decision is true for "yes", false for
 * "no" and null for "unclear". A failed vote has an error (older ones with decision
 * false beside it, which means nothing).
 */
export interface StoredVote {
  decision?: boolean | null;
  error?: string | null;
}

export type VoteAnswer = "yes" | "no" | "unclear" | "failed";

export function voteAnswer(vote: StoredVote): VoteAnswer {
  if (vote.error) return "failed";
  if (vote.decision === true) return "yes";
  return vote.decision === false ? "no" : "unclear";
}

export const ANSWER_LABEL: Record<VoteAnswer, string> = {
  yes: "Yes",
  no: "No",
  unclear: "Unclear",
  failed: "Failed",
};

export interface VoteTally {
  yes: number;
  no: number;
  unclear: number;
  failed: number;
  total: number;
}

export function tallyVotes(votes: StoredVote[]): VoteTally {
  const tally = { yes: 0, no: 0, unclear: 0, failed: 0, total: votes.length };
  for (const vote of votes) tally[voteAnswer(vote)]++;
  return tally;
}

/** "2 yes, 1 unclear", without the answers nobody gave. */
export function tallyText(tally: VoteTally): string {
  return (["yes", "no", "unclear", "failed"] as const)
    .filter((answer) => tally[answer] > 0)
    .map((answer) => `${tally[answer]} ${answer}`)
    .join(", ");
}

/** The votes of one model that failed in a run, and what its provider said. */
export interface FailedVotes {
  provider: string;
  model: string | null;
  failed: number;
  /** All votes of the model in the run */
  votes: number;
  /** Papers with a failed vote of the model */
  papers: number;
  reasons: { reason: string; count: number }[];
}

/** "12 of 90 votes failed, on 5 papers" */
export const failedVotesText = ({ failed, votes, papers }: FailedVotes) =>
  `${failed} of ${votes} votes failed, on ${papers} ${papers === 1 ? "paper" : "papers"}`;
