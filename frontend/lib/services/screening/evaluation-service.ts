/**
 * The title and abstract screening measured against one person's decisions, for the
 * papers' current verdicts or for any run on record, so that a pilot can compare the
 * wordings it tried.
 */
import { prisma } from "@/lib/db";
import {
  evaluateScreening,
  excludingCriteria,
  personPassesOn,
  toolPassesOn,
  type HumanDecision,
  type ScreeningEvaluation,
  type ToolVerdict,
} from "@/lib/evaluation";
import type { DifferenceKind } from "@/lib/differences";
import { compareModels, type ModelAlone } from "@/lib/model-comparison";
import { criterionName } from "@/lib/plain-verdict";
import { screeningsOf } from "@/lib/run-parts";
import { compactResult, type CompactResult } from "@/lib/stability";

export interface RunCriteriaText {
  researchQuestions?: string[];
  inclusionCriteria?: string[];
  exclusionCriteria?: string[];
}

export interface RunComparison {
  id: string;
  /** Its runs on record: more than one when it stopped and was taken up again */
  parts: string[];
  startedAt: string;
  trigger: string;
  /** 1 for the first wording of the criteria used in this study, 2 for the next, ... */
  wording: number;
  models: string[];
  promptFingerprint: string | null;
  serviceCommit: string | null;
  evaluation: ScreeningEvaluation;
}

export interface Difference {
  sourceId: string;
  title: string;
  doi: string | null;
  kind: DifferenceKind;
  person: HumanDecision;
  reason: string | null;
  note: string | null;
  tool: ToolVerdict;
  /** The criteria that excluded the paper, or stayed open, by their short name */
  criteria: { type: "inclusion" | "exclusion"; label: string; text: string; open: boolean }[];
  cause: string | null;
  causeNote: string | null;
}

export interface EvaluationData {
  raters: { rater: string; count: number }[];
  rater: string | null;
  runs: RunComparison[];
  /** The first run of the screening the evaluation and differences are of; null for the
   * current verdicts */
  runId: string | null;
  evaluation: ScreeningEvaluation | null;
  /** What each model alone would have decided; empty when one model screened */
  models: ModelAlone[];
  differences: Difference[];
}

/** Numbers the wordings of the criteria in the order the study used them. */
export function wordingNumbers(runs: { id: string; criteria: unknown }[]): Map<string, number> {
  const seen = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const run of runs) {
    const c = (run.criteria ?? {}) as RunCriteriaText;
    const key = JSON.stringify([c.inclusionCriteria ?? [], c.exclusionCriteria ?? []]);
    if (!seen.has(key)) seen.set(key, seen.size + 1);
    numbers.set(run.id, seen.get(key)!);
  }
  return numbers;
}

/** The criteria that decided against a paper, or left it open, from a run's compact result. */
export function decidingCriteria(
  result: CompactResult | null,
  criteria: RunCriteriaText,
  verdict: ToolVerdict,
): Difference["criteria"] {
  if (!result) return [];
  const pick = (type: "inclusion" | "exclusion") => {
    const texts =
      (type === "inclusion" ? criteria.inclusionCriteria : criteria.exclusionCriteria) ?? [];
    return result[type].flatMap((c, i) => {
      const against = type === "inclusion" ? c.met === false : c.met === true;
      if (verdict === "EXCLUDE" ? !against : c.met !== null) return [];
      const name = criterionName(texts[i], type === "inclusion" ? "I" : "E", i, 90);
      return [{ type, label: name.label, text: name.text, open: c.met === null }];
    });
  };
  return [...pick("inclusion"), ...pick("exclusion")];
}

export async function loadEvaluation(
  studyId: string,
  asked: { rater?: string | null; run?: string | null } = {},
): Promise<EvaluationData> {
  const groups = await prisma.referenceDecision.groupBy({
    by: ["rater"],
    where: { studyId },
    _count: { _all: true },
    orderBy: { rater: "asc" },
  });
  const raters = groups.map((g) => ({ rater: g.rater, count: g._count._all }));
  if (raters.length === 0) {
    return {
      raters,
      rater: null,
      runs: [],
      runId: null,
      evaluation: null,
      models: [],
      differences: [],
    };
  }
  const rater = raters.some((r) => r.rater === asked.rater) ? asked.rater! : raters[0].rater;

  const [decisions, runs] = await Promise.all([
    prisma.referenceDecision.findMany({
      where: { studyId, rater },
      select: {
        decision: true,
        reason: true,
        note: true,
        differenceCause: true,
        differenceNote: true,
        source: {
          select: {
            id: true,
            title: true,
            doi: true,
            screeningVerdict: true,
            analysis: { select: { inclusionCriteria: true, exclusionCriteria: true } },
            // What the latest screening on title and abstract found: the analysis holds the
            // full text's criteria once that has been screened
            runResults: {
              where: { run: { stage: "SCREENING" } },
              orderBy: { run: { startedAt: "desc" } },
              take: 1,
              select: { verdict: true, result: true, run: { select: { criteria: true } } },
            },
          },
        },
      },
      orderBy: { source: { title: "asc" } },
    }),
    prisma.screeningRun.findMany({
      where: { studyId, stage: "SCREENING", results: { some: {} } },
      orderBy: { startedAt: "asc" },
      select: {
        id: true,
        startedAt: true,
        trigger: true,
        criteria: true,
        config: true,
        serviceCommit: true,
        paperCount: true,
        included: true,
        excluded: true,
        needsReview: true,
        results: {
          where: { source: { referenceDecisions: { some: { rater } } } },
          select: { sourceId: true, verdict: true, result: true },
        },
      },
    }),
  ]);

  const wordings = wordingNumbers(runs);
  const screenings = screeningsOf(runs)
    .map((parts) => ({
      first: parts[0],
      parts: parts.map((run) => run.id),
      verdicts: new Map(parts.flatMap((run) => run.results.map((r) => [r.sourceId, r]))),
    }))
    .filter(({ verdicts }) => verdicts.size > 0);

  const comparisons: RunComparison[] = screenings.map(({ first, parts, verdicts }) => {
    const config = first.config as {
      models?: { model: string }[];
      promptFingerprint?: string;
    } | null;
    return {
      id: first.id,
      parts,
      startedAt: first.startedAt.toISOString(),
      trigger: first.trigger,
      wording: wordings.get(first.id)!,
      models: (config?.models ?? []).map((m) => m.model),
      promptFingerprint: config?.promptFingerprint ?? null,
      serviceCommit: first.serviceCommit,
      // Papers the run did not screen are not its misses: they are left out
      evaluation: evaluateScreening(
        decisions.flatMap((d) => {
          const result = verdicts.get(d.source.id);
          return result
            ? [{ human: d.decision as HumanDecision, tool: result.verdict as ToolVerdict }]
            : [];
        }),
      ),
    };
  });

  const chosen = screenings.find(({ parts }) => parts.includes(asked.run ?? "")) ?? null;
  const chosenVerdicts = chosen?.verdicts ?? null;
  const toolOf = (d: (typeof decisions)[number]) =>
    (chosenVerdicts ? chosenVerdicts.get(d.source.id)?.verdict : d.source.screeningVerdict) as
      | ToolVerdict
      | undefined
      | null;

  // What a verdict rests on: the chosen run, or the paper's latest screening. Null for papers
  // that an earlier version of the app screened, which kept no results by run.
  const basisOf = (d: (typeof decisions)[number]) => {
    const latest = d.source.runResults[0];
    const found = chosen
      ? { result: chosenVerdicts!.get(d.source.id)?.result, criteria: chosen.first.criteria }
      : latest && latest.verdict === d.source.screeningVerdict
        ? { result: latest.result, criteria: latest.run.criteria }
        : null;
    return (
      found && {
        result: (found.result ?? null) as CompactResult | null,
        criteria: found.criteria as RunCriteriaText,
      }
    );
  };

  const evaluation = evaluateScreening(
    decisions
      .filter((d) => !chosenVerdicts || chosenVerdicts.has(d.source.id))
      .map((d) => ({ human: d.decision as HumanDecision, tool: toolOf(d) ?? null })),
  );

  const differences = decisions.flatMap((d): Difference[] => {
    const tool = toolOf(d);
    const person = d.decision as HumanDecision;
    if (!tool || toolPassesOn(tool) === personPassesOn(person)) return [];
    const kind: DifferenceKind = personPassesOn(person) ? "missed" : "extra";
    const basis = basisOf(d);
    const criteria = basis
      ? decidingCriteria(basis.result, basis.criteria, tool)
      : currentCriteria(d.source.analysis, tool);
    return [
      {
        sourceId: d.source.id,
        title: d.source.title,
        doi: d.source.doi,
        kind,
        person,
        reason: d.reason,
        note: d.note,
        tool,
        criteria,
        cause: d.differenceCause,
        causeNote: d.differenceNote,
      },
    ];
  });

  return {
    raters,
    rater,
    runs: comparisons.reverse(),
    runId: chosen?.first.id ?? null,
    evaluation,
    models: compareModels(
      decisions.flatMap((d) => {
        if (!toolOf(d)) return [];
        const basis = basisOf(d);
        const { inclusionCriteria, exclusionCriteria } = d.source.analysis ?? {};
        const result = basis ? basis.result : compactResult(inclusionCriteria, exclusionCriteria);
        return [{ human: d.decision as HumanDecision, result }];
      }),
    ),
    // The papers the tool lost first: they weigh more than extra reading
    differences: [
      ...differences.filter((d) => d.kind === "missed"),
      ...differences.filter((d) => d.kind === "extra"),
    ],
  };
}

/** The same from the paper's stored analysis, which holds the criteria's texts. */
function currentCriteria(
  analysis: { inclusionCriteria: unknown; exclusionCriteria: unknown } | null,
  verdict: ToolVerdict,
): Difference["criteria"] {
  if (verdict === "EXCLUDE") {
    const all = [
      ...((analysis?.inclusionCriteria as unknown[] | null) ?? []),
      ...((analysis?.exclusionCriteria as unknown[] | null) ?? []),
    ] as { criterion?: string }[];
    const nInclusion = ((analysis?.inclusionCriteria as unknown[] | null) ?? []).length;
    return excludingCriteria(analysis).map((c) => {
      const index = all.findIndex(
        (x, i) => x.criterion === c.criterion && i < nInclusion === (c.type === "inclusion"),
      );
      const position = c.type === "inclusion" ? index : index - nInclusion;
      const name = criterionName(c.criterion, c.type === "inclusion" ? "I" : "E", position, 90);
      return { type: c.type, label: name.label, text: name.text, open: false };
    });
  }
  const open = (value: unknown, type: "inclusion" | "exclusion") =>
    ((value as { criterion?: string; undecided?: boolean }[] | null) ?? []).flatMap((c, i) => {
      if (!c.undecided) return [];
      const name = criterionName(c.criterion, type === "inclusion" ? "I" : "E", i, 90);
      return [{ type, label: name.label, text: name.text, open: true }];
    });
  return [
    ...open(analysis?.inclusionCriteria, "inclusion"),
    ...open(analysis?.exclusionCriteria, "exclusion"),
  ];
}
