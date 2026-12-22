import { Prisma, type Source } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { fetchClassificationConfig, frontendVersion } from "@/lib/app-version";
import {
  addStoredText,
  askPythonService,
  buildSourceContent,
  getChosenMetadata,
} from "@/lib/api-utils/source-preparation";
import { reserveRun } from "@/lib/screening-runs";
import { runInBackground } from "@/lib/services/screening/background-run";
import { anyLocalChanges, type RunOutcome } from "@/lib/services/screening/run-record";
import { addUsage, type ModelUsage } from "@/lib/services/screening/usage";
import { isIncluded } from "@/lib/source-groups";
import { estimateClassification } from "./estimate";
import { metadataResult } from "./metadata-facets";
import { saveResults } from "./persist";
import { planClassification, type PlannedPaper } from "./plan";
import { isMetadataFacet, schemeForRecord, schemeForService, type SchemeFacet } from "./scheme";
import { ClassificationError, type ServiceResult } from "./types";

export const runOptionsSchema = z.object({
  papers: z.enum(["included", "kept"]).default("included"),
  redo: z.enum(["missing", "outdated", "all"]).default("missing"),
  facetIds: z.array(z.string()).optional(),
  sourceIds: z.array(z.string()).optional(),
  depth: z.enum(["adaptive", "abstract", "full"]).default("adaptive"),
  /** Every configured model answers, and more than half of them decide */
  voting: z.boolean().default(false),
});
export type RunOptions = z.infer<typeof runOptionsSchema>;

/** The questions of the study, which every prompt states first. */
async function researchQuestionsOf(studyId: string): Promise<string[]> {
  const questions = await prisma.researchQuestion.findMany({
    where: { studyId },
    orderBy: { order: "asc" },
    select: { question: true },
  });
  return questions.map((q) => q.question);
}

/** Asks the models about one paper, and reads bound facets from its record. */
export async function classifyPaper(
  source: Source,
  facets: SchemeFacet[],
  researchQuestions: string[],
  options: Pick<RunOptions, "depth" | "voting">,
): Promise<{ results: ServiceResult[]; usage: ModelUsage[] }> {
  const bound = facets.filter(isMetadataFacet).map((facet) => metadataResult(facet, source));
  const asked = facets.filter((facet) => !isMetadataFacet(facet));
  if (asked.length === 0) return { results: bound, usage: [] };

  const content = buildSourceContent(source, getChosenMetadata(source), {
    includePublicationDate: true,
  });
  // The text is fetched only when the depth can make use of it
  const pdf =
    options.depth === "abstract" ? null : await addStoredText(content, source, "[classification]");
  if (!pdf && !content.abstract && !content.content_excerpt) {
    throw new ClassificationError("There is neither an abstract nor a PDF to read");
  }
  const reply = await askPythonService<{ classifications: ServiceResult[]; usage?: unknown }>(
    pdf ? "/api/classify/file" : "/api/classify/text",
    {
      sourceId: source.id,
      sourceContent: content,
      studyParameters: {
        research_questions: researchQuestions,
        classification_schema: schemeForService(asked),
      },
      options: { depth: options.depth, voting: options.voting },
    },
    pdf,
  );
  return {
    results: [...bound, ...reply.classifications],
    usage: addUsage([], reply.usage),
  };
}

/**
 * Starts classifying papers. The run goes on in the server after this returns, is on
 * record from its start, and can be continued where it stopped, since only what is
 * missing is asked again.
 */
export async function startClassification(
  studyId: string,
  options: RunOptions,
  startedBy: string | null = null,
): Promise<{ runId: string; papers: number; done: Promise<void> }> {
  const release = reserveRun(studyId, "classification");
  if (!release) {
    throw new ClassificationError("A classification of this study is running already.", 409);
  }
  try {
    const { papers, facets } = await planClassification(studyId, options);
    if (papers.length === 0) {
      throw new ClassificationError("Every one of these papers has a result on these facets.", 409);
    }
    const [researchQuestions, config] = await Promise.all([
      researchQuestionsOf(studyId),
      fetchClassificationConfig(options.voting),
    ]);
    if (!config) throw new ClassificationError("The python service does not answer.", 502);
    if (config.models.length === 0 && facets.some((f) => !isMetadataFacet(f))) {
      throw new ClassificationError(
        "No model is configured: set an API key in python-service/.env.",
      );
    }
    const estimate = await estimateClassification(studyId, options, papers).catch(() => null);

    const version = frontendVersion();
    const record = await prisma.screeningRun.create({
      data: {
        studyId,
        stage: "CLASSIFICATION",
        trigger: options.sourceIds?.length === 1 ? "single" : "classification",
        startedBy,
        paperCount: papers.length,
        frontendCommit: version.commit,
        serviceCommit: config.version.commit,
        localChanges: anyLocalChanges(version.localChanges, config.version.localChanges),
        config: {
          mode: config.mode,
          voting: config.voting,
          models: config.models,
          promptFingerprint: config.prompt_fingerprint,
          testMode: config.test_mode,
          pricesAsOf: config.prices_as_of ?? null,
          depth: options.depth,
        },
        criteria: { researchQuestions, facets: schemeForRecord(facets) },
        estimate: estimate
          ? (JSON.parse(JSON.stringify(estimate)) as Prisma.InputJsonObject)
          : Prisma.DbNull,
      },
      select: { id: true },
    });
    const done = runInBackground({
      runId: record.id,
      studyId,
      kind: "classification",
      papers,
      idOf: (paper) => paper.sourceId,
      concurrency: config.concurrency ?? 1,
      handle: (paper) => classifyAndSave(record.id, paper, researchQuestions, options),
    });
    return { runId: record.id, papers: papers.length, done };
  } finally {
    release();
  }
}

async function classifyAndSave(
  runId: string,
  paper: PlannedPaper,
  researchQuestions: string[],
  options: RunOptions,
): Promise<{ outcome: RunOutcome; usage: ModelUsage[] }> {
  const source = await prisma.source.findUniqueOrThrow({ where: { id: paper.sourceId } });
  const { results, usage } = await classifyPaper(source, paper.facets, researchQuestions, options);
  const { toCheck } = await saveResults({
    sourceId: source.id,
    facets: paper.facets,
    results,
    runId,
  });
  const asked = results.filter((r) => r.basis !== "METADATA");
  if (asked.length > 0 && asked.every((r) => r.outcome === "FAILED")) {
    return { outcome: "failed", usage };
  }
  // An included paper with results is classified; a kept one waits for its full text as before
  if (isIncluded(source) && source.status !== "CLASSIFIED") {
    await prisma.source.update({ where: { id: source.id }, data: { status: "CLASSIFIED" } });
  }
  return { outcome: toCheck > 0 ? "review" : "include", usage };
}
