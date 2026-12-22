/**
 * People reading titles and abstracts in the app: the papers the tool left open, and
 * sets of papers that reviewers decide on their own, without seeing what the tool or
 * another reviewer said.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { newAuditSeed, drawSample } from "@/lib/audit";
import {
  agreementOf,
  applyRule,
  CONSENSUS,
  pairLetter,
  ruleOutcome,
  type PaperPair,
  type RuleId,
} from "@/lib/agreement";
import type { HumanDecision } from "@/lib/evaluation";
import { personReadingChange } from "@/lib/api-utils/person-decisions";
import { criterionName } from "@/lib/plain-verdict";

export class ReadingError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export interface ReadingCriterion {
  type: "inclusion" | "exclusion";
  label: string;
  text: string;
}

/** The study's criteria with the short names people and models use for them. */
export async function readingCriteria(studyId: string): Promise<ReadingCriterion[]> {
  const parameters = await prisma.studyParameters.findUnique({
    where: { studyId },
    select: {
      inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
      exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
    },
  });
  const named = (type: "inclusion" | "exclusion", list: { criterion: string }[]) =>
    list.map(({ criterion }, i) => {
      const { label } = criterionName(criterion, type === "inclusion" ? "I" : "E", i);
      return { type, label, text: criterion };
    });
  return [
    ...named("inclusion", parameters?.inclusionCriteria ?? []),
    ...named("exclusion", parameters?.exclusionCriteria ?? []),
  ];
}

export async function readingOverview(studyId: string) {
  const [study, open, sets, decisions, criteria, papers] = await Promise.all([
    prisma.study.findUnique({
      where: { id: studyId },
      select: { id: true, title: true, status: true },
    }),
    prisma.source.findMany({
      where: { studyId, status: "NEEDS_REVIEW", finalDecision: null },
      orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
      select: { id: true },
    }),
    prisma.reviewSet.findMany({
      where: { studyId, purpose: "SCREENING" },
      orderBy: { createdAt: "asc" },
      include: { papers: { select: { sourceId: true } } },
    }),
    prisma.referenceDecision.findMany({
      where: { studyId },
      select: { sourceId: true, rater: true },
    }),
    readingCriteria(studyId),
    prisma.source.count({ where: { studyId } }),
  ]);
  if (!study) return null;

  const byRater = new Map<string, Set<string>>();
  for (const d of decisions) {
    byRater.set(d.rater, (byRater.get(d.rater) ?? new Set()).add(d.sourceId));
  }
  return {
    study,
    papers,
    criteria,
    openIds: open.map((s) => s.id),
    raters: [...byRater]
      .map(([rater, ids]) => ({ rater, decisions: ids.size }))
      .sort((a, b) => a.rater.localeCompare(b.rater)),
    sets: sets.map(({ papers: members, ...set }) => ({
      ...set,
      size: members.length,
      progress: [...byRater]
        .filter(([rater]) => rater !== CONSENSUS)
        .map(([rater, ids]) => ({
          rater,
          done: members.filter((m) => ids.has(m.sourceId)).length,
        }))
        .filter((p) => p.done > 0)
        .sort((a, b) => a.rater.localeCompare(b.rater)),
    })),
  };
}

/** Makes a set of all papers of the study, or of a random sample, in a random order. */
export async function createReviewSet(
  studyId: string,
  input: { name?: string; size?: number | null; seed?: number },
  createdBy: string | null,
) {
  const sources = await prisma.source.findMany({ where: { studyId }, select: { id: true } });
  if (sources.length === 0) throw new ReadingError("The study has no papers yet.");
  const size = Math.min(input.size ?? sources.length, sources.length);
  if (size < 1) throw new ReadingError("A set needs at least one paper.");
  const seed = input.seed ?? newAuditSeed();
  const ids = drawSample(
    sources.map((s) => s.id),
    size,
    seed,
  );
  const everything = size === sources.length;
  return prisma.reviewSet.create({
    data: {
      studyId,
      name: input.name?.trim() || (everything ? "All papers" : `Sample of ${size}`),
      seed,
      population: sources.length,
      createdBy,
      papers: { create: ids.map((sourceId, position) => ({ sourceId, position })) },
    },
    select: { id: true, name: true, seed: true, population: true },
  });
}

/** One reviewer's way through a set: every paper in order, with their own decisions only. */
export async function reviewSetFor(studyId: string, setId: string, rater: string) {
  const set = await prisma.reviewSet.findFirst({
    where: { id: setId, studyId },
    include: {
      papers: { orderBy: { position: "asc" }, select: { sourceId: true } },
      study: { select: { title: true } },
    },
  });
  if (!set) return null;
  const decisions = await prisma.referenceDecision.findMany({
    where: { studyId, rater, sourceId: { in: set.papers.map((p) => p.sourceId) } },
    select: { sourceId: true, decision: true, reason: true, note: true, seconds: true },
  });
  const own = new Map(decisions.map((d) => [d.sourceId, d]));
  return {
    id: set.id,
    study: set.study.title,
    name: set.name,
    seed: set.seed,
    population: set.population,
    papers: set.papers.map(({ sourceId }) => {
      const d = own.get(sourceId);
      return {
        id: sourceId,
        decision: (d?.decision ?? null) as HumanDecision | null,
        reason: d?.reason ?? null,
        note: d?.note ?? null,
        seconds: d?.seconds ?? null,
      };
    }),
  };
}

/** Stores one reviewer's decision on one paper, replacing their earlier one. */
export async function saveReviewerDecision(
  studyId: string,
  input: {
    sourceId: string;
    rater: string;
    decision: HumanDecision;
    reason?: string | null;
    note?: string | null;
    seconds?: number | null;
  },
  decidedBy: string | null,
) {
  const paper = await prisma.source.findFirst({
    where: { id: input.sourceId, studyId },
    select: { id: true },
  });
  if (!paper) throw new ReadingError("Paper not found", 404);
  const data = {
    decision: input.decision,
    reason: input.reason?.trim() || null,
    note: input.note?.trim() || null,
    origin: "APP",
    decidedBy,
  };
  const seconds = input.seconds == null ? null : Math.round(input.seconds);
  return prisma.referenceDecision.upsert({
    where: { sourceId_rater: { sourceId: input.sourceId, rater: input.rater } },
    create: { studyId, sourceId: input.sourceId, rater: input.rater, ...data, seconds },
    // Going back to a paper adds to the time spent on it
    update: { ...data, ...(seconds !== null ? { seconds: { increment: seconds } } : {}) },
  });
}

export interface PairDetail extends PaperPair {
  title: string;
  letter: ReturnType<typeof pairLetter>;
  firstReason: string | null;
  firstNote: string | null;
  secondReason: string | null;
  secondNote: string | null;
  consensusNote: string | null;
}

/** The papers two people both decided on, with their decisions and any consensus. */
export async function reviewerPairs(
  studyId: string,
  first: string,
  second: string,
): Promise<PairDetail[]> {
  const decisions = await prisma.referenceDecision.findMany({
    where: { studyId, rater: { in: [first, second, CONSENSUS] } },
    select: {
      sourceId: true,
      rater: true,
      decision: true,
      reason: true,
      note: true,
      source: { select: { title: true } },
    },
  });
  const papers = new Map<string, Record<string, (typeof decisions)[number]>>();
  for (const d of decisions) {
    papers.set(d.sourceId, { ...papers.get(d.sourceId), [d.rater]: d });
  }
  return [...papers.entries()]
    .flatMap(([sourceId, by]): PairDetail[] => {
      const a = by[first];
      const b = by[second];
      if (!a || !b) return [];
      const joint = by[CONSENSUS];
      return [
        {
          sourceId,
          title: a.source.title,
          first: a.decision,
          second: b.decision,
          letter: pairLetter(a.decision, b.decision),
          firstReason: a.reason,
          firstNote: a.note,
          secondReason: b.reason,
          secondNote: b.note,
          consensus: joint?.decision ?? null,
          consensusNote: joint?.note ?? null,
        },
      ];
    })
    .sort((x, y) => x.letter.localeCompare(y.letter) || x.title.localeCompare(y.title));
}

/** Two reviewers compared: agreement, and what each rule would make of the papers. */
export async function reviewerAgreement(studyId: string, first: string, second: string) {
  const [pairs, sets] = await Promise.all([
    reviewerPairs(studyId, first, second),
    readingOverview(studyId),
  ]);
  const count = (rule: RuleId) => {
    const result = applyRule(rule, pairs);
    return { on: result.on.length, out: result.out.length, discuss: result.discuss.length };
  };
  return {
    first,
    second,
    agreement: agreementOf(pairs),
    rules: { inclusive: count("inclusive"), discuss: count("discuss") },
    pairs,
    // Someone still reading a set must not see how the other decided on it
    unfinished: (sets?.sets ?? []).flatMap((set) =>
      [first, second].flatMap((rater) => {
        const done = set.progress.find((p) => p.rater === rater)?.done ?? 0;
        return done > 0 && done < set.size ? [{ set: set.name, rater, done, size: set.size }] : [];
      }),
    ),
  };
}

/**
 * Applies a decision rule to the papers two reviewers both decided on: papers that go on
 * wait for the full-text step, papers that are out are excluded. Papers still to discuss
 * are left as they are. Every change is logged as a person's decision.
 */
export async function applyReviewerDecisions(
  studyId: string,
  first: string,
  second: string,
  rule: RuleId,
  decidedBy: string | null,
) {
  const pairs = await reviewerPairs(studyId, first, second);
  if (pairs.length === 0) throw new ReadingError("The two have no paper in common.");
  const sources = await prisma.source.findMany({
    where: { id: { in: pairs.map((p) => p.sourceId) }, studyId },
    select: { id: true, status: true, hasPdf: true },
  });
  const byId = new Map(sources.map((s) => [s.id, s]));
  const result = { on: 0, out: 0, discuss: 0 };
  const updates: Prisma.PrismaPromise<unknown>[] = [];
  for (const pair of pairs) {
    const outcome = ruleOutcome(rule, pair);
    const source = byId.get(pair.sourceId);
    if (!source) continue;
    if (outcome === "DISCUSS") {
      result.discuss++;
      continue;
    }
    const out = outcome === "OUT";
    const note =
      `${first} and ${second}: ${pair.letter} (${pair.first.toLowerCase()}, ${pair.second.toLowerCase()})` +
      (pair.consensus ? `, agreed after discussion: ${pair.consensus.toLowerCase()}` : "") +
      (pair.consensusNote ? `, ${pair.consensusNote}` : "");
    updates.push(
      prisma.source.update({
        where: { id: source.id },
        data: personReadingChange(
          source,
          out
            ? "EXCLUDE"
            : pair.letter === "A" || pair.consensus === "INCLUDE"
              ? "INCLUDE"
              : "UNCERTAIN",
          { reason: out ? (pair.firstReason ?? pair.secondReason) : null, note },
          decidedBy,
        ),
      }),
    );
    result[out ? "out" : "on"]++;
  }
  // All or none, so that a failure halfway leaves no paper decided by half a rule
  await prisma.$transaction(updates);
  return result;
}
