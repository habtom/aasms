import { prisma } from "@/lib/db";
import { DATABASE_NAMES, flowColumn, type FlowPaper, type StudyFlow } from "@/lib/study-flow";
import { loadExclusionReasons } from "./exclusion-reasons";

const SNOWBALLING = "SNOWBALLING";

/** The numbers of the flow diagram, read from what the study stored on every paper. */
export async function getStudyFlow(studyId: string): Promise<StudyFlow> {
  const [sources, batches, candidates, reasonsOf] = await Promise.all([
    prisma.source.findMany({
      where: { studyId },
      select: {
        id: true,
        status: true,
        finalDecision: true,
        needsPdf: true,
        hasPdf: true,
        storagePath: true,
        screeningVerdict: true,
        fullTextVerdict: true,
        importBatchId: true,
        personDecisions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { fromStatus: true, toStatus: true, stage: true },
        },
      },
    }),
    prisma.importBatch.findMany({
      where: { studyId },
      orderBy: { startedAt: "asc" },
      select: {
        id: true,
        databaseSource: true,
        totalRecords: true,
        duplicates: true,
        searchProtocolEntry: { select: { database: true } },
      },
    }),
    prisma.snowballCandidate.groupBy({
      by: ["state"],
      where: { round: { studyId } },
      _count: { state: true },
    }),
    loadExclusionReasons(studyId),
  ]);

  const snowballed = new Set(
    batches.filter((b) => b.databaseSource === SNOWBALLING).map((b) => b.id),
  );
  const routes = {
    database: [] as FlowPaper[],
    snowballing: [] as FlowPaper[],
    byHand: [] as FlowPaper[],
  };
  for (const { importBatchId, personDecisions, ...source } of sources) {
    const paper = { ...source, person: personDecisions[0] ?? null };
    if (!importBatchId) routes.byHand.push(paper);
    else if (snowballed.has(importBatchId)) routes.snowballing.push(paper);
    else routes.database.push(paper);
  }
  const reasons = (papers: FlowPaper[]) => reasonsOf(papers.map((p) => p.id)).reasons;

  const searches = batches.filter((b) => !snowballed.has(b.id));
  const records = new Map<string, number>();
  for (const batch of searches) {
    const name =
      batch.searchProtocolEntry?.database ??
      DATABASE_NAMES[batch.databaseSource] ??
      batch.databaseSource;
    records.set(name, (records.get(name) ?? 0) + batch.totalRecords);
  }
  const sum = (pick: (batch: (typeof searches)[number]) => number) =>
    searches.reduce((total, batch) => total + pick(batch), 0);
  const byHand = { label: "Added by hand", records: routes.byHand.length };
  const imported = searches.length > 0;

  const main = imported
    ? flowColumn(
        routes.database,
        {
          identified: [...records].map(([label, n]) => ({ label, records: n })),
          open: 0,
          duplicates: sum((b) => b.duplicates),
          removed: Math.max(0, sum((b) => b.totalRecords - b.duplicates) - routes.database.length),
        },
        reasons,
      )
    : flowColumn(
        routes.byHand,
        { identified: [byHand], open: 0, duplicates: 0, removed: 0 },
        reasons,
      );

  const state = (name: string) => candidates.find((c) => c.state === name)?._count.state ?? 0;
  // Papers taken in without a list of what was found, for example by an older version
  const found = Math.max(
    candidates.reduce((total, c) => total + c._count.state, 0),
    routes.snowballing.length,
  );
  const alsoByHand = imported ? routes.byHand : [];
  const others =
    found + routes.snowballing.length + alsoByHand.length === 0
      ? null
      : flowColumn(
          [...routes.snowballing, ...alsoByHand],
          {
            identified: [
              ...(found > 0 ? [{ label: "Snowballing", records: found }] : []),
              ...(alsoByHand.length > 0 ? [byHand] : []),
            ],
            open: state("OPEN"),
            duplicates: state("KNOWN"),
            removed: Math.max(
              0,
              found - state("OPEN") - state("KNOWN") - routes.snowballing.length,
            ),
          },
          reasons,
        );

  const all = reasonsOf(null).reasons;
  const columns = others ? [main, others] : [main];
  const at = (step: "outOnAbstract" | "outOnText", key: string) =>
    columns.reduce(
      (total, column) => total + (column[step].reasons.find((r) => r.key === key)?.papers ?? 0),
      0,
    );
  return {
    main,
    others,
    included: columns.reduce((total, column) => total + column.included, 0),
    classified: sources.filter((s) => s.status === "CLASSIFIED" && s.finalDecision !== "EXCLUDE")
      .length,
    reasons: all.map((reason) => ({
      reason,
      onAbstract: at("outOnAbstract", reason.key),
      onText: at("outOnText", reason.key),
    })),
  };
}
