/**
 * The votes of a run that failed, by model, with what the provider said: whether a key has no
 * credit, a limit was reached, or a model declined to answer. The other models then decide a
 * criterion, or the paper goes to a person, so without this a run with many failed votes
 * looks like one with many difficult papers.
 */
import { prisma } from "@/lib/db";
import type { FailedVotes } from "@/lib/votes";

const LONGEST = 200;

/** Messages that differ in nothing but numbers and ids say the same. */
const kindOf = (error: string) =>
  error
    .replace(/\b(req|request|org|proj|resp|msg)[-_]\w+/gi, "")
    .replace(/\d+/g, "#")
    .slice(0, LONGEST);

/** The failed votes of each run. */
export const failedVotesByRun = (runIds: string[]) => countFailed(runIds, (runId) => runId);

/** The failed votes of runs that are the parts of one screening. */
export const failedVotesOf = async (runIds: string[]) =>
  (await countFailed(runIds, () => "all")).get("all") ?? [];

async function countFailed(
  runIds: string[],
  groupOf: (runId: string) => string,
): Promise<Map<string, FailedVotes[]>> {
  const groups = new Map<string, FailedVotes[]>();
  if (runIds.length === 0) return groups;

  const failed = await prisma.analysisVote.findMany({
    where: { runId: { in: runIds }, error: { not: null } },
    select: { runId: true, provider: true, model: true, error: true, analysisId: true },
    orderBy: { createdAt: "asc" },
  });
  if (failed.length === 0) return groups;

  const counts = await prisma.analysisVote.groupBy({
    by: ["runId", "provider", "model"],
    where: { runId: { in: runIds } },
    _count: { _all: true },
  });
  type Vote = { runId: string | null; provider: string; model: string | null };
  const keyOf = (v: Vote) => JSON.stringify([groupOf(v.runId!), v.provider, v.model]);
  const totals = new Map<string, number>();
  for (const c of counts) totals.set(keyOf(c), (totals.get(keyOf(c)) ?? 0) + c._count._all);

  const byModel = new Map<string, typeof failed>();
  for (const vote of failed) {
    byModel.set(keyOf(vote), [...(byModel.get(keyOf(vote)) ?? []), vote]);
  }
  for (const [key, own] of byModel) {
    const reasons = new Map<string, { reason: string; count: number }>();
    for (const { error } of own) {
      const said = error!.replace(/\s+/g, " ").trim();
      const entry = reasons.get(kindOf(said));
      if (entry) entry.count++;
      else {
        const reason = said.length > LONGEST ? `${said.slice(0, LONGEST)} ...` : said;
        reasons.set(kindOf(said), { reason, count: 1 });
      }
    }
    const group = groupOf(own[0].runId!);
    groups.set(group, [
      ...(groups.get(group) ?? []),
      {
        provider: own[0].provider,
        model: own[0].model,
        failed: own.length,
        votes: totals.get(key) ?? own.length,
        papers: new Set(own.map((v) => v.analysisId)).size,
        reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
      },
    ]);
  }
  for (const list of groups.values()) list.sort((a, b) => b.failed - a.failed);
  return groups;
}
