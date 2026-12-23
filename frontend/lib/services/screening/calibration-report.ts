/**
 * The comparison of the screening with a person as a Markdown text, for the protocol and
 * the paper: what ran, with which wording, and what came out. Numbers only; what they
 * mean for the study is for people to write.
 */
import { kappaFigure } from "@/lib/agreement";
import { prisma } from "@/lib/db";
import {
  HUMAN_DECISIONS,
  type HumanDecision,
  type Rate,
  type ScreeningEvaluation,
  type ToolVerdict,
} from "@/lib/evaluation";
import { countCauses, DIFFERENCE_CAUSES, isDifferenceCause } from "@/lib/differences";
import type { ModelAlone } from "@/lib/model-comparison";
import { criterionName } from "@/lib/plain-verdict";
import { differenceInWords, runSetup, type RunSetup } from "@/lib/fixed-setup";
import { judgedBy, leftBy } from "@/lib/run-parts";
import { stabilityOverview } from "@/lib/services/stability/stability-service";
import type { StabilityReport } from "@/lib/stability";
import { failedVotesText, type FailedVotes } from "@/lib/votes";
import type { Difference, EvaluationData, RunComparison } from "./evaluation-service";
import { failedVotesOf } from "./failed-votes";
import { fixesOf } from "./fixed-setup";
import { addUsage, formatUsd, usageCost, type ModelPrice, type ModelUsage } from "./usage";

export interface ReportRun {
  startedAt: Date;
  finishedAt: Date | null;
  frontendCommit: string | null;
  serviceCommit: string | null;
  localChanges: boolean | null;
  config: {
    mode?: string;
    voting?: boolean;
    promptFingerprint?: string;
    testMode?: boolean;
    models?: {
      provider: string;
      model: string;
      temperature?: number | null;
      reasoning_effort?: string;
      thinking_level?: string;
      price?: ModelPrice | null;
    }[];
  } | null;
  criteria: {
    researchQuestions?: string[];
    inclusionCriteria?: string[];
    exclusionCriteria?: string[];
  };
  usage: unknown;
  paperCount: number;
  included: number;
  excluded: number;
  needsReview: number;
  problem: string | null;
}

export interface ReportInput {
  study: string;
  rater: string;
  madeAt: Date;
  evaluation: ScreeningEvaluation;
  models: ModelAlone[];
  runs: RunComparison[];
  /** The screening: one run, or its parts when it stopped and was taken up again */
  parts: ReportRun[];
  votes: { total: number; unclear: number; failed: number; quotesNotFound: number } | null;
  failedVotes: FailedVotes[];
  differences: Difference[];
  stability: { report: StabilityReport; seed: number; createdAt: Date } | null;
  /** How the screening stands to the set-up the study has fixed, if it has */
  setup?: RunSetup | null;
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const day = (date: Date) => date.toISOString().slice(0, 10);

const rate = (r: Rate | null) =>
  r
    ? `${pct(r.value)} (${r.count} of ${r.total}; 95% interval ${pct(r.low)} to ${pct(r.high)})`
    : "not defined (no papers)";

const PERSON: Record<HumanDecision, string> = {
  INCLUDE: "Included",
  UNCERTAIN: "Uncertain",
  EXCLUDE: "Excluded",
};
const TOOL: Record<ToolVerdict, string> = {
  INCLUDE: "kept",
  REVIEW: "left for review",
  EXCLUDE: "excluded",
};

/** The criteria by their label: the one their text starts with ("IC3: ..."), or their number. */
const named = (items: string[] | undefined, kind: "I" | "E") =>
  (items ?? []).map((text, i) => criterionName(text, kind, i, Infinity));

/** Text for a table cell or list item: one line, without the table's own sign. */
const cell = (text: string) => text.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

const minute = (date: Date) => `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function renderReport(input: ReportInput): string {
  const { evaluation: e, parts, rater } = input;
  const out: string[] = [];
  const line = (text = "") => out.push(text);

  line(`# Screening compared with ${rater}: ${input.study}`);
  line();
  line(`Made by AASMS on ${day(input.madeAt)}.`);
  line();
  line("## Result");
  line();
  line(
    `- Papers compared: ${e.compared}${e.notScreened > 0 ? ` (${e.notScreened} more were not screened by the tool)` : ""}`,
  );
  line(`- Recall (papers ${rater} passed on that the tool passed on too): ${rate(e.recall)}`);
  line(
    `- ${rater}'s exclusions the tool passed on anyway (extra reading): ${rate(e.passedOnOfExcluded)}`,
  );
  line(`- Precision (papers the tool passed on that ${rater} passed on too): ${rate(e.precision)}`);
  line(`- Papers the tool excluded, which nobody has to read: ${rate(e.excludedByTool)}`);
  line(
    e.kappa
      ? `- Cohen's kappa on passed on or excluded: ${kappaFigure(e.kappa.value)} (95% interval ${kappaFigure(e.kappa.low)} to ${kappaFigure(e.kappa.high)}); agreement ${rate(e.agreement)}`
      : "- Cohen's kappa: not defined (one side said the same on every paper)",
  );
  line();
  line(`| ${rater} | Tool kept | Tool left for review | Tool excluded |`);
  line("|---|---:|---:|---:|");
  for (const human of HUMAN_DECISIONS) {
    const row = e.table[human];
    if (human === "UNCERTAIN" && row.INCLUDE + row.REVIEW + row.EXCLUDE === 0) continue;
    line(`| ${PERSON[human]} | ${row.INCLUDE} | ${row.REVIEW} | ${row.EXCLUDE} |`);
  }
  line();
  line(
    "A paper counts as passed on when it is kept or left for review (tool), or included or uncertain (person): a person then reads it. Intervals of shares are Wilson intervals.",
  );

  if (input.models.length > 0) {
    const kappa = (of: ScreeningEvaluation) => (of.kappa ? kappaFigure(of.kappa.value) : "n/a");
    line();
    line("## By model");
    line();
    line(
      "| Who decides | Recall | Exclusions passed on | Kappa | Against the vote | Unclear | Failed |",
    );
    line("|---|---|---|---:|---:|---:|---:|");
    line(
      `| The vote of all | ${rate(e.recall)} | ${rate(e.passedOnOfExcluded)} | ${kappa(e)} | | | |`,
    );
    for (const m of input.models) {
      line(
        `| ${m.model} alone | ${rate(m.evaluation.recall)} | ${rate(m.evaluation.passedOnOfExcluded)} | ${kappa(m.evaluation)} | ${m.against} of ${m.compared} | ${m.unclear} of ${m.votes} | ${m.failed} of ${m.votes} |`,
      );
    }
    line();
    line(
      "What the same rule would have decided with the votes of one model only, from the votes on record. Against the vote: criteria that the vote decided and the model answered the other way.",
    );
  }

  if (input.runs.length > 1) {
    line();
    line("## By run");
    line();
    line("| Started | Wording | Papers | Recall | Exclusions passed on | Kappa | Prompts |");
    line("|---|---:|---:|---|---|---:|---|");
    for (const r of input.runs) {
      line(
        `| ${minute(new Date(r.startedAt))}${r.parts.length > 1 ? ` (in ${r.parts.length} parts)` : ""} | ${r.wording} | ${r.evaluation.compared} | ${rate(r.evaluation.recall)} | ${rate(r.evaluation.passedOnOfExcluded)} | ${r.evaluation.kappa ? kappaFigure(r.evaluation.kappa.value) : "n/a"} | ${r.promptFingerprint ?? "unknown"} |`,
      );
    }
    line();
    line(
      "Wording numbers count the versions of the criteria this study has used, the first being 1.",
    );
  }

  if (parts.length > 0) {
    const [run, last] = [parts[0], parts.at(-1)!];
    const config = run.config;
    const sum = (count: "included" | "excluded" | "needsReview") =>
      parts.reduce((total, part) => total + part[count], 0);
    const left = leftBy(last);
    line();
    line("## Set-up of the run");
    line();
    line(
      `- Started ${minute(run.startedAt)}${last.finishedAt ? `, finished ${minute(last.finishedAt)}` : ", no end recorded"}`,
    );
    line(
      `- Papers: ${parts.reduce((total, part) => total + judgedBy(part), left)} (${sum("included")} kept, ${sum("needsReview")} left for review, ${sum("excluded")} excluded, ${left} not screened)`,
    );
    if (parts.length > 1) {
      line(
        `- It stopped early and was taken up again with the same models, prompts and criteria, ${parts.length} runs in all:`,
      );
      for (const part of parts) {
        const why =
          leftBy(part) > 0 ? `; ${part.problem ?? "stopped without a reason on record"}` : "";
        line(`  - ${minute(part.startedAt)}: ${judgedBy(part)} papers${why}`);
      }
    } else if (left > 0 && run.problem) line(`- Why papers were not screened: ${run.problem}`);
    const versions = parts.map(
      (part) =>
        `${part.frontendCommit ?? "unknown"}${part.serviceCommit && part.serviceCommit !== part.frontendCommit ? ` (python service ${part.serviceCommit})` : ""}${part.localChanges ? ", with local changes" : ""}`,
    );
    line(`- Code: ${[...new Set(versions)].join("; then ")}`);
    if (config) {
      line(
        `- Decision rule: ${config.voting ? "every model answers yes, no or unclear on each criterion, and more than half of the valid votes decide" : "one model answers yes, no or unclear on each criterion"}; a paper is kept when every inclusion criterion is met and no exclusion criterion is, excluded when a decided criterion rules it out, and otherwise left for review`,
      );
      line(
        `- ${config.mode === "all_criteria" ? "All criteria in one call per model" : "One call per criterion and model"}`,
      );
      line(`- Prompt fingerprint: ${config.promptFingerprint ?? "unknown"}`);
      if (config.testMode) line("- **Test mode: fake models. These numbers mean nothing.**");
      line("- Models:");
      for (const m of config.models ?? []) {
        const settings = [
          m.temperature != null ? `temperature ${m.temperature}` : null,
          m.reasoning_effort ? `reasoning effort ${m.reasoning_effort}` : null,
          m.thinking_level ? `thinking level ${m.thinking_level}` : null,
        ].filter(Boolean);
        line(`  - ${m.model}${settings.length ? ` (${settings.join(", ")})` : ""}`);
      }
      const usage = parts.reduce<ModelUsage[]>((all, part) => addUsage(all, part.usage), []);
      if (usage.length > 0) {
        line(`- Cost at list prices: ${formatUsd(usageCost(usage, config.models).usd)}`);
      }
    }
    if (input.setup) {
      const { state, fixedAt, differences, versions } = input.setup;
      const on = day(new Date(fixedAt));
      if (state === "fixed") {
        line(
          `- Fixed set-up: the set-up of this run was fixed for the study on ${on}. Every other screening of titles and abstracts is compared with it`,
        );
      } else if (state === "same") {
        line(`- Fixed set-up: the same as the set-up fixed for the study on ${on}`);
      } else {
        line(`- Fixed set-up: this run differs from the set-up fixed for the study on ${on}:`);
        for (const d of differences) line(`  - ${differenceInWords(d)}`);
      }
      if (versions.length > 0) {
        line("- A provider answered with a version of a model that the fixed run never had:");
        for (const d of versions) line(`  - ${differenceInWords(d)}`);
      }
    }
    if (input.votes && input.votes.total > 0) {
      const v = input.votes;
      line(
        `- Votes: ${v.total}, of which ${v.unclear} unclear (${pct(v.unclear / v.total)}) and ${v.failed} failed (${pct(v.failed / v.total)}); ${v.quotesNotFound} quotes were not found in the paper's text`,
      );
      for (const f of input.failedVotes) {
        const reasons = f.reasons.map(({ reason, count }) => `${reason} (${count})`).join("; ");
        line(`  - ${f.model ?? f.provider}: ${failedVotesText(f)}: ${reasons}`);
      }
    }
    const list = (title: string, items: { label: string; text: string }[]) => {
      if (items.length === 0) return;
      line();
      line(`### ${title}`);
      line();
      for (const { label, text } of items) line(`- **${label}.** ${text}`);
    };
    list(
      "Research questions as sent",
      (run.criteria.researchQuestions ?? []).map((question, i) => ({
        label: `RQ${i + 1}`,
        text: question.replace(/\s+/g, " ").trim(),
      })),
    );
    list("Inclusion criteria as sent", named(run.criteria.inclusionCriteria, "I"));
    list("Exclusion criteria as sent", named(run.criteria.exclusionCriteria, "E"));
  }

  line();
  line("## Differences");
  line();
  const missed = input.differences.filter((d) => d.kind === "missed");
  const extra = input.differences.filter((d) => d.kind === "extra");
  if (input.differences.length === 0) {
    line("None.");
  } else {
    line(
      `${missed.length} papers that ${rater} passed on and the tool excluded, ${extra.length} that ${rater} excluded and the tool passed on. Causes, as noted when the papers were read again:`,
    );
    line();
    for (const { cause, count } of countCauses(input.differences)) {
      line(
        `- ${cause === "none" ? "No cause noted yet" : DIFFERENCE_CAUSES[cause].label}: ${count}`,
      );
    }
    for (const [title, group] of [
      [`${rater} passed on, the tool excluded`, missed],
      [`${rater} excluded, the tool passed on`, extra],
    ] as const) {
      if (group.length === 0) continue;
      line();
      line(`### ${title} (${group.length})`);
      line();
      line("| Paper | DOI | Person | Tool | Criteria | Cause | Note |");
      line("|---|---|---|---|---|---|---|");
      for (const d of group) {
        const person = [PERSON[d.person], d.reason, d.note].filter(Boolean).join("; ");
        const cause = isDifferenceCause(d.cause) ? DIFFERENCE_CAUSES[d.cause].label : "";
        line(
          `| ${cell(d.title)} | ${d.doi ?? ""} | ${cell(person)} | ${TOOL[d.tool]} | ${d.criteria.map((c) => c.label + (c.open ? " (open)" : "")).join(", ")} | ${cause} | ${cell(d.causeNote ?? "")} |`,
        );
      }
    }
  }

  if (input.stability) {
    const { report: s, seed, createdAt } = input.stability;
    line();
    line("## Stability: a sample screened twice");
    line();
    line(
      `- Drawn ${day(createdAt)} with seed ${seed}: ${s.sample} papers (${s.drawn.passedOn} passed on, ${s.drawn.excluded} excluded), ${s.screened} screened again`,
    );
    line(`- Passed on again: ${rate(s.passedOnAgain)}`);
    line(`- Excluded again: ${rate(s.excludedAgain)}`);
    line(`- Same verdict (kept, review or excluded): ${rate(s.sameVerdict)}`);
    if (s.weightedAgreement !== null) {
      line(
        `- Weighted to all screened papers: agreement ${pct(s.weightedAgreement)}, Cohen's kappa ${s.weightedKappa == null ? "not defined" : kappaFigure(s.weightedKappa)}`,
      );
    }
  }
  line();
  return out.join("\n");
}

/** Collects what the report needs for the chosen screening (or the latest one) and writes it. */
export async function calibrationReport(studyId: string, data: EvaluationData): Promise<string> {
  const ids = (data.runs.find((r) => r.id === data.runId) ?? data.runs[0])?.parts ?? [];
  const [study, parts, votes, failedVotes, overview, fixes] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { title: true } }),
    prisma.screeningRun.findMany({ where: { id: { in: ids } }, orderBy: { startedAt: "asc" } }),
    prisma.analysisVote.findMany({
      where: { runId: { in: ids } },
      select: { decision: true, error: true, quoteFound: true },
    }),
    failedVotesOf(ids),
    stabilityOverview(studyId).catch(() => null),
    fixesOf(studyId),
  ]);
  // The parts of one screening have one set-up; the versions that answered are those of all
  const standings = parts.flatMap((part) => runSetup(fixes, part) ?? []);
  const versions = new Map(standings.flatMap((s) => s.versions).map((v) => [v.what + v.here, v]));
  const setup =
    standings.find((s) => s.state === "fixed") ??
    (standings[0] && { ...standings[0], versions: [...versions.values()] }) ??
    null;
  const stability =
    overview?.check && overview.report && overview.report.screened > 0
      ? {
          report: overview.report,
          seed: overview.check.seed,
          createdAt: new Date(overview.check.createdAt),
        }
      : null;
  return renderReport({
    study: study?.title ?? "Study",
    rater: data.rater ?? "a person",
    madeAt: new Date(),
    evaluation: data.evaluation!,
    models: data.models,
    runs: data.runs,
    parts: parts as unknown as ReportRun[],
    votes: votes.length
      ? {
          total: votes.length,
          unclear: votes.filter((v) => !v.error && v.decision === null).length,
          failed: votes.filter((v) => v.error).length,
          quotesNotFound: votes.filter((v) => v.quoteFound === false).length,
        }
      : null,
    failedVotes,
    differences: data.differences,
    stability,
    setup,
  });
}
