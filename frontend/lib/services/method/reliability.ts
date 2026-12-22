import { prisma } from "@/lib/db";
import { agreementOf, CONSENSUS, kappaFigure, kappaWord, pairLetter } from "@/lib/agreement";
import { evaluateScreening, type Kappa } from "@/lib/evaluation";
import { classificationAgreement, STUDY } from "@/lib/services/classification/reference";

/** Two sets of decisions on the same papers, and how far they agree. */
export interface Comparison {
  task: "screening" | "classification";
  /** What was decided: the screening, or the facet */
  what: string;
  first: string;
  /** Another person, or null for the tool */
  second: string | null;
  papers: number;
  same: number;
  kappa: Pick<Kappa, "value"> & Partial<Kappa>;
}

const pairsOf = <T>(list: T[]): [T, T][] =>
  list.flatMap((a, i) => list.slice(i + 1).map((b): [T, T] => [a, b]));

/**
 * How reliable the decisions of the study are, as far as it was measured: people against
 * each other and against the tool, on the screening and on each facet.
 */
export async function reliability(studyId: string): Promise<Comparison[]> {
  const [decisions, placed] = await Promise.all([
    prisma.referenceDecision.findMany({
      where: { studyId, rater: { not: CONSENSUS } },
      select: {
        rater: true,
        sourceId: true,
        decision: true,
        source: { select: { title: true, screeningVerdict: true } },
      },
    }),
    prisma.referenceClassification.findMany({
      where: { studyId },
      distinct: ["rater"],
      orderBy: { rater: "asc" },
      select: { rater: true },
    }),
  ]);
  const result: Comparison[] = [];

  const byRater = new Map<string, Map<string, (typeof decisions)[number]>>();
  for (const d of decisions) {
    byRater.set(d.rater, (byRater.get(d.rater) ?? new Map()).set(d.sourceId, d));
  }
  const raters = [...byRater.keys()].sort((a, b) => a.localeCompare(b));
  const what = "Title and abstract screening";
  for (const [first, second] of pairsOf(raters)) {
    const other = byRater.get(second)!;
    const agreement = agreementOf(
      [...byRater.get(first)!.values()].flatMap((a) => {
        const b = other.get(a.sourceId);
        return b
          ? [{ sourceId: a.sourceId, first: a.decision, second: b.decision, consensus: null }]
          : [];
      }),
    );
    if (agreement.papers === 0 || !agreement.kappa) continue;
    const { papers, same, kappa } = agreement;
    result.push({ task: "screening", what, first, second, papers, same, kappa });
  }
  for (const rater of raters) {
    const measured = evaluateScreening(
      [...byRater.get(rater)!.values()].map((d) => ({
        human: d.decision,
        tool: d.source.screeningVerdict,
      })),
    );
    if (!measured.kappa || !measured.agreement) continue;
    result.push({
      task: "screening",
      what,
      first: rater,
      second: null,
      papers: measured.compared,
      same: measured.agreement.count,
      kappa: measured.kappa,
    });
  }

  const people = placed.map((p) => p.rater);
  const classified: [string, string | null][] = [
    ...pairsOf(people),
    ...people.map((p): [string, null] => [p, null]),
  ];
  for (const [first, second] of classified) {
    for (const facet of await classificationAgreement(studyId, first, second ?? STUDY)) {
      const kappa = facet.kappa ?? (facet.pooled === null ? null : { value: facet.pooled });
      if (!kappa || facet.papers === 0) continue;
      result.push({
        task: "classification",
        what: facet.name,
        first,
        second,
        papers: facet.papers,
        same: facet.same,
        kappa,
      });
    }
  }
  return result;
}

/** "0.72 (substantial)", as a text reports a kappa. */
export const kappaText = (kappa: { value: number }) =>
  `${kappaFigure(kappa.value)} (${kappaWord(kappa.value)})`;

/** Papers on which two people disagreed, and those settled in a discussion. */
export async function disagreements(studyId: string) {
  const decisions = await prisma.referenceDecision.findMany({
    where: { studyId },
    select: { sourceId: true, rater: true, decision: true },
  });
  const byPaper = new Map<string, typeof decisions>();
  for (const d of decisions) byPaper.set(d.sourceId, [...(byPaper.get(d.sourceId) ?? []), d]);
  let differ = 0;
  let settled = 0;
  for (const list of byPaper.values()) {
    const own = list.filter((d) => d.rater !== CONSENSUS);
    if (
      pairsOf(own).every(([a, b]) => ["A", "C", "F"].includes(pairLetter(a.decision, b.decision)))
    )
      continue;
    differ++;
    if (list.length > own.length) settled++;
  }
  return { differ, settled };
}
