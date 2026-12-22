import { prisma } from "@/lib/db";
import { fetchClassificationConfig } from "@/lib/app-version";
import { needsCheck } from "@/lib/classification";
import { codeKey } from "@/lib/codes";
import { personLabel } from "@/lib/current-user";
import { publicationYear } from "@/lib/publication-year";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { facetView } from "./paper-facets";
import { classificationCounts, paperGroup, STATE_SELECT } from "./plan";
import { classificationSets } from "./reference";
import { isKeywordFacet, isMetadataFacet, loadScheme } from "./scheme";

/** Everything the classification page shows: the scheme, how far it has come, the runs. */
export async function classificationOverview(studyId: string) {
  const [study, scheme, papers, single, voting, runs, sets] = await Promise.all([
    prisma.study.findUnique({
      where: { id: studyId },
      select: {
        id: true,
        title: true,
        status: true,
        researchQuestions: {
          orderBy: { order: "asc" },
          select: { id: true, question: true, facets: { select: { facetId: true } } },
        },
      },
    }),
    loadScheme(studyId),
    prisma.source.findMany({ where: { studyId }, select: STATE_SELECT }),
    fetchClassificationConfig(false),
    fetchClassificationConfig(true),
    prisma.screeningRun.findMany({
      where: { studyId, stage: "CLASSIFICATION" },
      orderBy: { startedAt: "desc" },
      take: 20,
    }),
    classificationSets(studyId),
  ]);
  if (!study) return null;
  const ids = scheme.map((f) => f.id);
  const [assigned, concepts, mappings] = await Promise.all([
    prisma.classification.groupBy({
      by: ["facetId", "categoryId"],
      where: { facetId: { in: ids }, categoryId: { not: null } },
      _count: { analysisId: true },
    }),
    prisma.facetKeyword.findMany({
      where: { facetId: { in: ids } },
      select: { facetId: true, keyword: true },
    }),
    prisma.facetKeywordMapping.findMany({
      where: { facetId: { in: ids }, status: { in: ["APPROVED", "REJECTED"] } },
      select: { facetId: true, keyword: true },
    }),
  ]);
  const inCategory = new Map(assigned.map((a) => [a.categoryId, a._count.analysisId]));
  const placed = new Set(mappings.map((m) => `${m.facetId}|${codeKey(m.keyword)}`));
  const codes = new Map<string, Set<string>>();
  for (const c of concepts) {
    codes.set(c.facetId, (codes.get(c.facetId) ?? new Set()).add(codeKey(c.keyword)));
  }
  const counts = classificationCounts(papers, scheme);
  const live = liveScreeningRuns(studyId, Date.now(), "classification");

  return {
    study: { id: study.id, title: study.title, status: study.status },
    researchQuestions: study.researchQuestions.map(({ facets, ...rq }) => ({
      ...rq,
      facetIds: facets.map((f) => f.facetId),
    })),
    facets: scheme.map((facet) => {
      const own = codes.get(facet.id) ?? new Set<string>();
      return {
        ...facetView(facet),
        ...counts.byFacet.get(facet.id)!,
        papersIn: Object.fromEntries(
          facet.categories.map((c) => [c.id, inCategory.get(c.id) ?? 0]),
        ),
        codes: own.size,
        codesToPlace: [...own].filter((key) => !placed.has(`${facet.id}|${key}`)).length,
      };
    }),
    groups: counts.groups,
    toCheck: counts.toCheck,
    papersToCheck: counts.papersToCheck,
    running: live[0]
      ? {
          runId: live[0].id,
          total: live[0].total,
          done: live[0].done,
          stopping: live[0].stopping,
        }
      : null,
    config: single && {
      models: single.models,
      votingModels: voting?.voting ? voting.models : [],
      testMode: single.test_mode,
      promptFingerprint: single.prompt_fingerprint,
    },
    runs: runs.map((run) => ({
      id: run.id,
      status:
        run.status === "RUNNING" && !live.some((l) => l.id === run.id) ? "STOPPED" : run.status,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      startedByName: personLabel(run.startedBy),
      paperCount: run.paperCount,
      done: run.included,
      needsReview: run.needsReview,
      failed: run.failed,
      problem: run.problem,
      config: run.config as {
        voting: boolean;
        depth?: string;
        promptFingerprint?: string;
        testMode?: boolean;
        models: { model: string; price?: { input: number; output: number } | null }[];
      } | null,
      facets: ((run.criteria as { facets?: { name: string }[] } | null)?.facets ?? []).map(
        (f) => f.name,
      ),
      usage: run.usage,
    })),
    ...sets,
  };
}
export type ClassificationOverview = NonNullable<
  Awaited<ReturnType<typeof classificationOverview>>
>;

/**
 * The papers with results, in the order they came, each with the facets on which a person
 * is asked: the queue of the checking page.
 */
export async function checkQueue(studyId: string) {
  const [study, scheme, papers] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { title: true } }),
    loadScheme(studyId),
    prisma.source.findMany({
      where: { studyId, analysis: { facetResults: { some: {} } } },
      orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
      select: { ...STATE_SELECT, publicationDate: true, venue: true },
    }),
  ]);
  if (!study) return null;
  const order = new Map(scheme.map((f, i) => [f.id, i]));
  return {
    study: study.title,
    facets: scheme.map((f) => ({
      id: f.id,
      name: f.name,
      concepts: isKeywordFacet(f),
      metadata: isMetadataFacet(f),
    })),
    papers: papers
      .filter((paper) => paperGroup(paper) !== null)
      .map((paper) => ({
        id: paper.id,
        title: paper.title,
        year: publicationYear(paper.publicationDate),
        venue: paper.venue,
        toCheck: (paper.analysis?.facetResults ?? [])
          .filter(needsCheck)
          .map((r) => ({ facetId: r.facetId, review: r.review! }))
          .sort((a, b) => (order.get(a.facetId) ?? 0) - (order.get(b.facetId) ?? 0)),
      })),
  };
}
export type CheckQueue = NonNullable<Awaited<ReturnType<typeof checkQueue>>>;
