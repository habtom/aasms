import { prisma } from "@/lib/db";
import {
  askPythonService,
  buildSourceContent,
  FileWithoutText,
  getChosenMetadata,
  storedText,
} from "@/lib/api-utils/source-preparation";
import {
  inclusionOutcome,
  normalizeInclusionResult,
  persistInclusionAnalysis,
  persistVotingData,
} from "@/lib/api-utils/analysis-persistence";
import type { ScreeningOutcome } from "@/lib/screening-outcome";
import { reserveRun } from "@/lib/screening-runs";
import { noteNoText } from "@/lib/services/texts/read";
import { hasText } from "@/lib/source-groups";
import { runInBackground } from "./background-run";
import { criteriaOf, type StudyCriteria } from "./criteria";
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
 *
 * So no model is asked unless a text was read from the stored file. A file without text (a
 * scan, a locked or damaged PDF, an empty page) is noted with the paper (`noteNoText`), and
 * the paper waits for a copy with text or for a person: `FileWithoutText`.
 */

export class FullTextError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const VERDICT = { include: "INCLUDE", exclude: "EXCLUDE", review: "REVIEW" } as const;
const STATUS = { include: "INCLUDED", exclude: "EXCLUDED", review: "NEEDS_REVIEW" } as const;

/** Asks the models about one paper's text and stores the votes and what they decided. */
async function screenText(
  source: FullTextSource,
  criteria: StudyCriteria,
  runId: string,
): Promise<{ outcome: ScreeningOutcome; usage: unknown }> {
  // Before the file is opened: what is found in it is found in the file as it is stored now
  const began = new Date();
  await prisma.source.update({
    where: { id: source.id },
    data: { status: "ANALYZING_INCLUSION" },
  });
  try {
    const content = buildSourceContent(source, getChosenMetadata(source), {
      includePublicationDate: true,
    });
    const { pdf, page } = await storedText(source, "[full-text]");
    if (!pdf) {
      // The text of a PDF is read by the python service, which says when there is none
      if (!page?.trim()) {
        throw new FileWithoutText(
          hasText(source) ? "The stored page holds no text." : "No text is stored for this paper.",
        );
      }
      content.content_excerpt = page;
    }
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
    if (error instanceof FileWithoutText) {
      // Kept with the paper, so that no run takes it again before another file is stored
      await noteNoText(source.id, error.reason, began).catch((failed) =>
        console.error("[full-text] could not note a file without text", source.id, failed),
      );
      throw new FileWithoutText(error.reason, source.title);
    }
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
    // Why the paper was not judged stands in the record of the run
    const why = error instanceof Error ? error.message : String(error);
    await finishRunRecord(record.id, 1, 1, why).catch(() => {});
    throw error;
  }
}
