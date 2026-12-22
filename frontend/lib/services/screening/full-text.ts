import { prisma } from "@/lib/db";
import {
  addStoredText,
  askPythonService,
  buildSourceContent,
  getChosenMetadata,
} from "@/lib/api-utils/source-preparation";
import {
  inclusionOutcome,
  normalizeInclusionResult,
  persistInclusionAnalysis,
  persistVotingData,
} from "@/lib/api-utils/analysis-persistence";
import type { ScreeningOutcome } from "@/lib/screening-outcome";
import { reserveRun } from "@/lib/screening-runs";
import { runInBackground } from "./background-run";
import { estimateForRecord } from "./estimate";
import { fullTextCandidates, type FullTextSource } from "./full-text-papers";
import {
  commonImportBatch,
  countRunOutcome,
  currentSetup,
  finishRunRecord,
  startRunRecord,
} from "./run-record";
import { addUsage } from "./usage";

/**
 * The second screening: the study's criteria against the paper's text. It takes papers
 * that passed the title and abstract screening and whose text is there. A paper without
 * its text waits; asking the same question of the abstract again would add nothing.
 */

export class FullTextError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function criteriaOf(studyId: string) {
  const study = await prisma.study.findUnique({
    where: { id: studyId },
    select: {
      researchQuestions: { orderBy: { order: "asc" }, select: { question: true } },
      parameters: {
        select: {
          inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
          exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
        },
      },
    },
  });
  const criteria = {
    researchQuestions: study?.researchQuestions.map((rq) => rq.question) ?? [],
    inclusionCriteria: study?.parameters?.inclusionCriteria.map((c) => c.criterion) ?? [],
    exclusionCriteria: study?.parameters?.exclusionCriteria.map((c) => c.criterion) ?? [],
  };
  if (criteria.inclusionCriteria.length + criteria.exclusionCriteria.length === 0) {
    throw new FullTextError("The study has no inclusion or exclusion criteria yet.");
  }
  return criteria;
}

const VERDICT = { include: "INCLUDE", exclude: "EXCLUDE", review: "REVIEW" } as const;
const STATUS = { include: "INCLUDED", exclude: "EXCLUDED", review: "NEEDS_REVIEW" } as const;

/** Asks the models about one paper's text and stores the votes and what they decided. */
async function screenText(
  source: FullTextSource,
  criteria: Awaited<ReturnType<typeof criteriaOf>>,
  runId: string,
): Promise<{ outcome: ScreeningOutcome; usage: unknown }> {
  await prisma.source.update({
    where: { id: source.id },
    data: { status: "ANALYZING_INCLUSION" },
  });
  try {
    const content = buildSourceContent(source, getChosenMetadata(source), {
      includePublicationDate: true,
    });
    const pdf = await addStoredText(content, source, "[full-text]");
    const reply = await askPythonService<Record<string, unknown>>(
      pdf ? "/api/analyze-inclusion/file" : "/api/analyze-inclusion/text",
      {
        source_id: source.id,
        source_content: content,
        study_parameters: {
          research_questions: criteria.researchQuestions,
          inclusion_criteria: criteria.inclusionCriteria,
          exclusion_criteria: criteria.exclusionCriteria,
        },
      },
      pdf,
    );
    const result = normalizeInclusionResult(reply);
    const outcome = inclusionOutcome(reply, result);
    const analysis = await persistInclusionAnalysis(
      source.id,
      content.content_excerpt,
      reply,
      result,
    );
    await persistVotingData(
      analysis.id,
      result.inclusionCriteria,
      result.exclusionCriteria,
      "FULL_TEXT",
      runId,
    );
    await prisma.source.update({
      where: { id: source.id },
      data: {
        fullTextVerdict: VERDICT[outcome],
        status: STATUS[outcome],
        decisionRationale: outcome === "exclude" ? result.exclusionReasoning || null : null,
      },
    });
    return { outcome, usage: reply.usage };
  } catch (error) {
    // The paper goes back to where it was, to be screened again: a failure says nothing
    // about it, neither for the study nor against it
    await prisma.source
      .update({ where: { id: source.id }, data: { status: source.status } })
      .catch(() => {});
    throw error;
  }
}

/** Starts the full-text screening of every paper that waits for it. */
export async function startFullTextScreening(
  studyId: string,
  options: { sourceIds?: string[]; startedBy?: string | null } = {},
): Promise<{ runId: string; papers: number; done: Promise<void> }> {
  const release = reserveRun(studyId, "full_text");
  if (!release) {
    throw new FullTextError("A full-text screening of this study is running already.", 409);
  }
  try {
    const papers = await fullTextCandidates(studyId, options.sourceIds);
    if (papers.length === 0) {
      throw new FullTextError("No paper waits for the full-text screening with its text.", 409);
    }
    const criteria = await criteriaOf(studyId);
    const setup = await currentSetup();
    if (!setup.config) throw new FullTextError("The python service does not answer.", 502);
    const record = await startRunRecord({
      studyId,
      stage: "FULL_TEXT",
      trigger: "full_text",
      paperCount: papers.length,
      importBatchId: commonImportBatch(papers),
      criteria,
      setup,
      startedBy: options.startedBy ?? null,
      estimate: await estimateForRecord(
        studyId,
        "FULL_TEXT",
        papers.map((p) => p.id),
      ),
    });
    const done = runInBackground({
      runId: record.id,
      studyId,
      kind: "full_text",
      papers,
      idOf: (paper) => paper.id,
      concurrency: setup.config.full_text_concurrency ?? 1,
      handle: (paper) => screenText(paper, criteria, record.id),
    });
    return { runId: record.id, papers: papers.length, done };
  } finally {
    release();
  }
}

/** Screens the text of one paper and waits for the outcome. */
export async function screenOneFullText(
  source: FullTextSource,
  startedBy: string | null = null,
): Promise<ScreeningOutcome> {
  const criteria = await criteriaOf(source.studyId);
  const record = await startRunRecord({
    studyId: source.studyId,
    stage: "FULL_TEXT",
    trigger: "full_text",
    paperCount: 1,
    importBatchId: source.importBatchId,
    criteria,
    setup: await currentSetup(),
    startedBy,
  });
  try {
    const { outcome, usage } = await screenText(source, criteria, record.id);
    await countRunOutcome(record.id, outcome, addUsage([], usage));
    await finishRunRecord(record.id, 1, 1);
    return outcome;
  } catch (error) {
    await countRunOutcome(record.id, "failed").catch(() => {});
    await finishRunRecord(record.id, 1, 1).catch(() => {});
    throw error;
  }
}
