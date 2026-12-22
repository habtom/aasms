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
import { stabilityOverview } from "@/lib/services/stability/stability-service";
import type { StabilityReport } from "@/lib/stability";
import { failedVotesText, type FailedVotes } from "@/lib/votes";
import type { Difference, EvaluationData, RunComparison } from "./evaluation-service";
import { failedVotesByRun } from "./failed-votes";
import { formatUsd, parseUsage, usageCost, type ModelPrice } from "./usage";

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
  failed: number;
}

export interface ReportInput {
  study: string;
  rater: string;
  madeAt: Date;
  evaluation: ScreeningEvaluation;
  models: ModelAlone[];
  runs: RunComparison[];
  run: ReportRun | null;
  votes: { total: number; unclear: number; failed: number; quotesNotFound: number } | null;
  failedVotes: FailedVotes[];
  differences: Difference[];
  stability: { report: StabilityReport; seed: number; createdAt: Date } | null;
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

export function renderReport(input: ReportInput): string {
  const { evaluation: e, run, rater } = input;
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
        `| ${r.startedAt.slice(0, 16).replace("T", " ")} UTC | ${r.wording} | ${r.evaluation.compared} | ${rate(r.evaluation.recall)} | ${rate(r.evaluation.passedOnOfExcluded)} | ${r.evaluation.kappa ? kappaFigure(r.evaluation.kappa.value) : "n/a"} | ${r.promptFingerprint ?? "unknown"} |`,
      );
    }
    line();
    line(
      "Wording numbers count the versions of the criteria this study has used, the first being 1.",
    );
  }

  if (run) {
    const config = run.config;
    line();
    line("## Set-up of the run");
    line();
    line(
      `- Started ${run.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC${run.finishedAt ? `, finished ${run.finishedAt.toISOString().slice(0, 16).replace("T", " ")} UTC` : ", no end recorded"}`,
    );
    line(
      `- Papers: ${run.paperCount} (${run.included} kept, ${run.needsReview} left for review, ${run.excluded} excluded, ${run.failed} not screened)`,
    );
    line(
      `- Code: ${run.frontendCommit ?? "unknown"}${run.serviceCommit && run.serviceCommit !== run.frontendCommit ? ` (python service ${run.serviceCommit})` : ""}${run.localChanges ? ", with local changes" : ""}`,
    );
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
      const usage = parseUsage(run.usage);
      if (usage.length > 0) {
        line(`- Cost at list prices: ${formatUsd(usageCost(usage, config.models).usd)}`);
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

/** Collects what the report needs for the chosen run (or the latest one) and writes it. */
export async function calibrationReport(studyId: string, data: EvaluationData): Promise<string> {
  const runId = data.runId ?? data.runs[0]?.id ?? null;
  const [study, run, votes, failedVotes, overview] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { title: true } }),
    runId ? prisma.screeningRun.findUnique({ where: { id: runId } }) : null,
    runId
      ? prisma.analysisVote.findMany({
          where: { runId },
          select: { decision: true, error: true, quoteFound: true },
        })
      : [],
    failedVotesByRun(runId ? [runId] : []),
    stabilityOverview(studyId).catch(() => null),
  ]);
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
    run: run as unknown as ReportRun | null,
    votes: votes.length
      ? {
          total: votes.length,
          unclear: votes.filter((v) => !v.error && v.decision === null).length,
          failed: votes.filter((v) => v.error).length,
          quotesNotFound: votes.filter((v) => v.quoteFound === false).length,
        }
      : null,
    failedVotes: (runId && failedVotes.get(runId)) || [],
    differences: data.differences,
    stability,
  });
}
