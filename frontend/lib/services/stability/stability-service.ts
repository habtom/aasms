/**
 * Stability checks on the database: drawing the sample, screening it once more (the
 * papers themselves stay as they are), and the report. See lib/stability.ts.
 */
import { prisma } from "@/lib/db";
import { publicationYear } from "@/lib/publication-year";
import { newAuditSeed } from "@/lib/audit";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { readNdjsonLines } from "@/lib/sse-stream";
import { screeningOutcome, type ScreeningResult } from "@/lib/screening-outcome";
import {
  compactResult,
  compareStability,
  drawStabilitySample,
  setupNotes,
  type CompactResult,
  type Verdict,
} from "@/lib/stability";
import {
  countRunOutcome,
  currentSetup,
  finishRunRecord,
  startRunRecord,
  type RunOutcome,
} from "@/lib/services/screening/run-record";
import { estimateForRecord } from "@/lib/services/screening/estimate";
import { addUsage, type ModelUsage } from "@/lib/services/screening/usage";

export class StabilityError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const VERDICT_OF: Record<"include" | "exclude" | "review", Verdict> = {
  include: "INCLUDE",
  exclude: "EXCLUDE",
  review: "REVIEW",
};

// The checks being screened in this server process, so that one is not run twice
const store = globalThis as typeof globalThis & { __aasmsStabilityRuns?: Set<string> };
const running = () => (store.__aasmsStabilityRuns ??= new Set<string>());
export const isStabilityRunning = (checkId: string) => running().has(checkId);

/**
 * The papers whose latest word is the title and abstract screening: screened, with the
 * screening's analysis still stored (no full-text analysis replaced it). A stability
 * check draws from them, and "Screen again" screens them all.
 */
export async function stabilityCandidates(studyId: string) {
  const sources = await prisma.source.findMany({
    where: {
      studyId,
      screeningVerdict: { not: null },
      fullTextVerdict: null,
      status: { notIn: ["ANALYZING_INCLUSION", "ANALYZING_CLASSIFICATION", "CLASSIFIED"] },
      analysis: { is: { votes: { none: { stage: "FULL_TEXT" } } } },
    },
    select: { id: true, screeningVerdict: true },
  });
  return sources.map((s) => ({ id: s.id, verdict: s.screeningVerdict as Verdict }));
}

/** Draws a sample and keeps a copy of the screening's result for each paper. */
export async function createStabilityCheck(
  studyId: string,
  size: number,
  startedBy: string | null,
  seed = newAuditSeed(),
) {
  const candidates = await stabilityCandidates(studyId);
  if (candidates.length === 0) {
    throw new StabilityError("No screened papers to draw from yet.");
  }
  const draw = drawStabilitySample(candidates, size, seed);
  const sources = await prisma.source.findMany({
    where: { id: { in: draw.ids } },
    select: {
      id: true,
      screeningVerdict: true,
      analysis: { select: { inclusionCriteria: true, exclusionCriteria: true } },
    },
  });
  return prisma.stabilityCheck.create({
    data: {
      studyId,
      seed,
      sampleSize: sources.length,
      passedOnPopulation: draw.passedOnPopulation,
      excludedPopulation: draw.excludedPopulation,
      startedBy,
      papers: {
        create: sources.map((s) => {
          const first = compactResult(s.analysis?.inclusionCriteria, s.analysis?.exclusionCriteria);
          return {
            sourceId: s.id,
            firstVerdict: s.screeningVerdict!,
            ...(first ? { firstResult: JSON.parse(JSON.stringify(first)) } : {}),
          };
        }),
      },
    },
    select: { id: true, sampleSize: true, seed: true },
  });
}

/**
 * Screens the papers of a check that have no second result yet, the way the import
 * screening does, and stores the results with the check: the papers, their status and
 * their analysis are not touched. Recorded as a screening run ("stability").
 */
export async function runStabilityCheck(
  checkId: string,
  startedBy: string | null,
): Promise<{ runId: string; papers: number; done: Promise<void> }> {
  if (isStabilityRunning(checkId)) {
    throw new StabilityError("This check is being screened right now.", 409);
  }
  const check = await prisma.stabilityCheck.findUnique({
    where: { id: checkId },
    select: {
      id: true,
      studyId: true,
      papers: {
        where: { secondVerdict: null },
        select: {
          id: true,
          source: {
            select: {
              id: true,
              title: true,
              authors: true,
              publicationDate: true,
              venue: true,
              doi: true,
              abstract: true,
              originalUrl: true,
            },
          },
        },
      },
      study: {
        select: {
          researchQuestions: { orderBy: { order: "asc" }, select: { question: true } },
          parameters: {
            select: {
              inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
              exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
            },
          },
        },
      },
    },
  });
  if (!check) throw new StabilityError("No such check.", 404);
  if (check.papers.length === 0) throw new StabilityError("Every paper of this check is screened.");

  running().add(checkId);
  try {
    const criteria = {
      researchQuestions: check.study.researchQuestions.map((q) => q.question),
      inclusionCriteria: check.study.parameters?.inclusionCriteria.map((c) => c.criterion) ?? [],
      exclusionCriteria: check.study.parameters?.exclusionCriteria.map((c) => c.criterion) ?? [],
    };
    const [setup, estimate] = await Promise.all([
      currentSetup(),
      estimateForRecord(
        check.studyId,
        "SCREENING",
        check.papers.map((p) => p.source.id),
      ),
    ]);
    if (!setup.config) throw new StabilityError("The python service does not answer.", 502);
    const record = await startRunRecord({
      studyId: check.studyId,
      stage: "SCREENING",
      trigger: "stability",
      paperCount: check.papers.length,
      importBatchId: null,
      criteria,
      setup,
      startedBy,
      estimate,
    });
    await prisma.stabilityCheck.update({
      where: { id: checkId },
      data: { status: "RUNNING", runId: record.id },
    });
    const done = screenPapers(checkId, record.id, check.papers, criteria).finally(() =>
      running().delete(checkId),
    );
    return { runId: record.id, papers: check.papers.length, done };
  } catch (error) {
    running().delete(checkId);
    throw error;
  }
}

type CheckPaper = {
  id: string;
  source: {
    id: string;
    title: string;
    authors: string[];
    publicationDate: Date | null;
    venue: string | null;
    doi: string | null;
    abstract: string | null;
    originalUrl: string | null;
  };
};

async function screenPapers(
  checkId: string,
  runId: string,
  papers: CheckPaper[],
  criteria: {
    researchQuestions: string[];
    inclusionCriteria: string[];
    exclusionCriteria: string[];
  },
) {
  let handled = 0;
  let usage: ModelUsage[] = [];
  // What stopped the run, or why papers of it were not judged
  let problem: string | null = null;
  const count = (outcome: RunOutcome) => countRunOutcome(runId, outcome, usage).catch(() => {});
  try {
    const response = await fetch(`${PYTHON_SERVICE_URL}/api/import/process-batch-stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // The fields of the import screening (import/stream)
        sources: papers.map(({ source: s }) => ({
          title: s.title,
          authors: s.authors,
          publication_date: publicationYear(s.publicationDate)?.toString(),
          year: publicationYear(s.publicationDate) ?? undefined,
          venue: s.venue,
          doi: s.doi,
          abstract: s.abstract,
          url: s.originalUrl,
        })),
        research_questions: criteria.researchQuestions,
        inclusion_criteria: criteria.inclusionCriteria,
        exclusion_criteria: criteria.exclusionCriteria,
      }),
    });
    if (!response.ok || !response.body) {
      throw new Error(`The screening service answered ${response.status}`);
    }

    for await (const line of readNdjsonLines(response.body.getReader())) {
      let event: {
        type?: string;
        index: number;
        result?: ScreeningResult;
        error?: string;
        usage?: unknown;
        reason?: string;
      };
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === "stopped") problem = event.reason ?? null;
      const paper = papers[event.index];
      if (!paper) continue;
      if (event.type === "progress" && event.result) {
        handled++;
        usage = addUsage(usage, event.result.usage);
        const outcome = screeningOutcome(event.result);
        const second: CompactResult | null = compactResult(
          event.result.inclusion_criteria,
          event.result.exclusion_criteria,
        );
        await prisma.stabilityPaper.update({
          where: { id: paper.id },
          data: {
            secondVerdict: VERDICT_OF[outcome],
            ...(second ? { secondResult: JSON.parse(JSON.stringify(second)) } : {}),
            error: null,
            screenedAt: new Date(),
          },
        });
        await count(outcome);
      } else if (event.type === "error") {
        handled++;
        problem = event.error ?? "The screening failed";
        usage = addUsage(usage, event.usage);
        await prisma.stabilityPaper.update({
          where: { id: paper.id },
          data: { error: problem },
        });
        await count("failed");
      }
    }
  } catch (error) {
    console.error("[stability] the second screening stopped", error);
    problem = "The python service ended in the middle. ./scripts/up.sh starts it again.";
  } finally {
    try {
      const left = await prisma.stabilityPaper.count({
        where: { checkId, secondVerdict: null },
      });
      await finishRunRecord(runId, handled, papers.length, problem);
      await prisma.stabilityCheck.update({
        where: { id: checkId },
        data: { status: left === 0 ? "FINISHED" : "STOPPED" },
      });
    } catch (error) {
      console.error("[stability] could not close the check", error);
    }
  }
}

/** The study's checks, newest first, and the report of one (the newest by default). */
export async function stabilityOverview(studyId: string, checkId?: string | null) {
  const checks = await prisma.stabilityCheck.findMany({
    where: { studyId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      createdAt: true,
      seed: true,
      sampleSize: true,
      passedOnPopulation: true,
      excludedPopulation: true,
      status: true,
      runId: true,
    },
  });
  const selected = checks.find((c) => c.id === checkId) ?? checks[0];
  if (!selected) return { checks: [], check: null, report: null, notes: [], toScreen: [] };

  const [papers, parameters, secondRun] = await Promise.all([
    prisma.stabilityPaper.findMany({
      where: { checkId: selected.id },
      select: {
        sourceId: true,
        firstVerdict: true,
        firstResult: true,
        secondVerdict: true,
        secondResult: true,
        error: true,
        source: { select: { title: true } },
      },
    }),
    prisma.studyParameters.findUnique({
      where: { studyId },
      select: {
        inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
        exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
      },
    }),
    selected.runId
      ? prisma.screeningRun.findUnique({
          where: { id: selected.runId },
          select: { config: true, problem: true },
        })
      : null,
  ]);

  // The runs that cast the first votes of these papers
  const firstVotes = await prisma.analysisVote.findMany({
    where: {
      stage: "SCREENING",
      superseded: false,
      runId: { not: null },
      analysis: { sourceId: { in: papers.map((p) => p.sourceId) } },
    },
    select: { runId: true },
    distinct: ["runId"],
  });
  const firstRuns = await prisma.screeningRun.findMany({
    where: { id: { in: firstVotes.flatMap((v) => (v.runId ? [v.runId] : [])) } },
    select: { config: true },
  });

  const report = compareStability(
    papers.map((p) => ({
      sourceId: p.sourceId,
      title: p.source.title,
      firstVerdict: p.firstVerdict as Verdict,
      firstResult: p.firstResult as CompactResult | null,
      secondVerdict: (p.secondVerdict as Verdict | null) ?? null,
      secondResult: p.secondResult as CompactResult | null,
      error: p.error,
    })),
    { passedOn: selected.passedOnPopulation, excluded: selected.excludedPopulation },
    {
      inclusion: parameters?.inclusionCriteria.map((c) => c.criterion) ?? [],
      exclusion: parameters?.exclusionCriteria.map((c) => c.criterion) ?? [],
    },
  );
  const runningNow = isStabilityRunning(selected.id);
  return {
    checks: checks.map((c) => ({
      ...c,
      // A check left "running" by a server that stopped is stopped
      status: c.status === "RUNNING" && !isStabilityRunning(c.id) ? "STOPPED" : c.status,
    })),
    check: {
      ...selected,
      status: selected.status === "RUNNING" && !runningNow ? "STOPPED" : selected.status,
      running: runningNow,
      // Why papers of it are still to be screened, where a problem kept them from it
      problem: runningNow ? null : (secondRun?.problem ?? null),
    },
    report,
    notes:
      report.screened > 0
        ? setupNotes(
            firstRuns.map((r) => r.config as Parameters<typeof setupNotes>[1]),
            (secondRun?.config ?? null) as Parameters<typeof setupNotes>[1],
          )
        : [],
    toScreen: runningNow
      ? []
      : papers.filter((p) => p.secondVerdict === null).map((p) => p.sourceId),
  };
}
