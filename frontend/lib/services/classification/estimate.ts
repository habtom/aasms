import { prisma } from "@/lib/db";
import { fetchClassificationConfig } from "@/lib/app-version";
import { buildSourceContent, getChosenMetadata } from "@/lib/api-utils/source-preparation";
import type { DepthId } from "@/lib/classification";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import {
  historyFromRuns,
  type EstimateRange,
  type ScreeningEstimate,
} from "@/lib/services/screening/estimate";
import { hasText } from "@/lib/source-groups";
import type { PlannedPaper } from "./plan";
import { isMetadataFacet, schemeForService } from "./scheme";
import { ClassificationError } from "./types";

/** Adds up estimates of groups of papers that are asked about different facets. */
export function addEstimates(parts: ScreeningEstimate[]): ScreeningEstimate {
  const add = (a: EstimateRange, b: EstimateRange): EstimateRange => ({
    low: a.low + b.low,
    mid: a.mid + b.mid,
    high: a.high + b.high,
  });
  return parts.reduce((sum, part) => ({
    ...sum,
    papers: sum.papers + part.papers,
    calls: sum.calls + part.calls,
    criteria: Math.max(sum.criteria, part.criteria),
    cost_usd: sum.cost_usd && part.cost_usd ? add(sum.cost_usd, part.cost_usd) : null,
    minutes: add(sum.minutes, part.minutes),
    text_upper_bound: sum.text_upper_bound || part.text_upper_bound,
    models: sum.models.map((model) => {
      const other = part.models.find((m) => m.model === model.model);
      if (!other) return model;
      return {
        ...model,
        calls: model.calls + other.calls,
        input_tokens: add(model.input_tokens, other.input_tokens),
        output_tokens: add(model.output_tokens, other.output_tokens),
        cost_usd: model.cost_usd && other.cost_usd ? add(model.cost_usd, other.cost_usd) : null,
      };
    }),
  }));
}

/** What the planned work should cost and take, or null when no model is asked. */
export async function estimateClassification(
  studyId: string,
  options: { depth: DepthId; voting: boolean },
  planned: PlannedPaper[],
): Promise<ScreeningEstimate | null> {
  // Papers that are asked about the same facets get the same prompt
  const groups = new Map<string, PlannedPaper[]>();
  for (const paper of planned) {
    const asked = paper.facets.filter((f) => !isMetadataFacet(f));
    if (asked.length === 0) continue;
    const key = asked.map((f) => f.id).join();
    groups.set(key, [...(groups.get(key) ?? []), { ...paper, facets: asked }]);
  }
  if (groups.size === 0) return null;

  const [config, questions, sources, runs] = await Promise.all([
    fetchClassificationConfig(options.voting),
    prisma.researchQuestion.findMany({
      where: { studyId },
      orderBy: { order: "asc" },
      select: { question: true },
    }),
    prisma.source.findMany({ where: { id: { in: planned.map((p) => p.sourceId) } } }),
    prisma.screeningRun.findMany({
      where: { stage: "CLASSIFICATION", status: "FINISHED" },
      orderBy: { startedAt: "desc" },
      take: 50,
    }),
  ]);
  if (!config) throw new ClassificationError("The python service does not answer.", 502);
  const history = historyFromRuns(
    runs.filter((run) => (run.config as { depth?: string } | null)?.depth === options.depth),
    config,
  );
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  const parts = await Promise.all(
    [...groups.values()].map(async (papers) => {
      const response = await fetch(`${PYTHON_SERVICE_URL}/api/classification-estimate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          papers: papers.flatMap(({ sourceId }) => {
            const source = sourceById.get(sourceId);
            if (!source) return [];
            const content = buildSourceContent(source, getChosenMetadata(source), {
              includePublicationDate: true,
            });
            const hasPdf = hasText(source) && options.depth !== "abstract";
            return [
              {
                title: content.title,
                abstract: content.abstract,
                venue: content.venue,
                publication_date: content.publication_date || null,
                has_pdf: hasPdf,
                text_chars: hasPdf ? null : String(content.content_excerpt || "").length,
              },
            ];
          }),
          facets: schemeForService(papers[0].facets),
          research_questions: questions.map((q) => q.question),
          depth: options.depth,
          voting: options.voting,
          measured: history.measured,
          measured_seconds_per_paper: history.secondsPerPaper,
        }),
      });
      if (!response.ok) {
        throw new ClassificationError(
          `The python service could not estimate (${response.status})`,
          502,
        );
      }
      return (await response.json()) as ScreeningEstimate;
    }),
  );
  return addEstimates(parts);
}
