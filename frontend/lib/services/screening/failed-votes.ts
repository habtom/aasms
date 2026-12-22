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

export async function failedVotesByRun(runIds: string[]): Promise<Map<string, FailedVotes[]>> {
  const byRun = new Map<string, FailedVotes[]>();
  if (runIds.length === 0) return byRun;

  const failed = await prisma.analysisVote.findMany({
    where: { runId: { in: runIds }, error: { not: null } },
    select: { runId: true, provider: true, model: true, error: true, analysisId: true },
    orderBy: { createdAt: "asc" },
  });
  if (failed.length === 0) return byRun;

  const totals = await prisma.analysisVote.groupBy({
    by: ["runId", "provider", "model"],
    where: { runId: { in: [...new Set(failed.map((v) => v.runId!))] } },
    _count: { _all: true },
  });
  for (const { runId, provider, model, _count } of totals) {
    const own = failed.filter(
      (v) => v.runId === runId && v.provider === provider && v.model === model,
    );
    if (own.length === 0) continue;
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
    byRun.set(runId!, [
      ...(byRun.get(runId!) ?? []),
      {
        provider,
        model,
        failed: own.length,
        votes: _count._all,
        papers: new Set(own.map((v) => v.analysisId)).size,
        reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
      },
    ]);
  }
  for (const list of byRun.values()) list.sort((a, b) => b.failed - a.failed);
  return byRun;
}
