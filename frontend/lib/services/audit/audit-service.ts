import { prisma } from "@/lib/db";
import {
  AUDIT_FRACTION,
  auditSampleSize,
  buildAuditOverview,
  drawSample,
  hasSplitVotes,
  newAuditSeed,
  type AuditBatchStatus,
  type AuditKind,
} from "@/lib/audit";

/** A draw that the rules of the check do not allow, with the HTTP status to answer with. */
export class AuditDrawError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AuditDrawError";
  }
}

const VOTING_SELECT = { select: { votingEnabled: true, votingSummary: true } } as const;

/** The state of the check for each import of the study. */
export async function getAuditOverview(studyId: string): Promise<AuditBatchStatus[]> {
  const [sources, draws, batches] = await Promise.all([
    prisma.source.findMany({
      where: {
        studyId,
        OR: [
          { screeningVerdict: "EXCLUDE" },
          { status: "ANALYZING_INCLUSION" },
          { auditDrawId: { not: null } },
        ],
      },
      select: {
        id: true,
        importBatchId: true,
        status: true,
        screeningVerdict: true,
        auditDrawId: true,
        auditDecision: true,
        analysis: VOTING_SELECT,
      },
    }),
    prisma.auditDraw.findMany({ where: { studyId }, orderBy: { createdAt: "asc" } }),
    prisma.importBatch.findMany({
      where: { studyId },
      select: { id: true, fileName: true, databaseSource: true },
      orderBy: { startedAt: "asc" },
    }),
  ]);
  return buildAuditOverview(sources, draws, batches);
}

export interface NewAuditDraw {
  importBatchId: string | null;
  kind: AuditKind;
  fraction?: number;
  seed?: number;
}

/**
 * Draws papers of one import for the check. SAMPLE draws a random share of the
 * exclusions the models agreed on, once the screening of the import has finished.
 * FULL adds all the remaining ones, and only after the sample found a paper that
 * should have been kept. Both are logged with their size, and the sample with its seed.
 */
export async function createAuditDraw(studyId: string, input: NewAuditDraw) {
  const overview = await getAuditOverview(studyId);
  const batch = overview.find((b) => b.importBatchId === input.importBatchId);
  if (!batch) {
    throw new AuditDrawError("The screening excluded no papers of this import.", 404);
  }

  if (input.kind === "SAMPLE") {
    if (batch.sample) {
      throw new AuditDrawError("The sample of this import was drawn already.", 409);
    }
    if (batch.unscreened > 0) {
      throw new AuditDrawError(
        `The screening of this import has not finished: ${batch.unscreened} papers are still waiting.`,
        409,
      );
    }
  } else {
    if (batch.full) {
      throw new AuditDrawError("All exclusions of this import are in the check already.", 409);
    }
    if (!batch.sample || batch.sample.kept === 0) {
      throw new AuditDrawError(
        "All exclusions are checked only after the sample found a paper that should have been kept.",
        409,
      );
    }
  }

  const candidates = await prisma.source.findMany({
    where: {
      studyId,
      importBatchId: input.importBatchId,
      screeningVerdict: "EXCLUDE",
      auditDrawId: null,
    },
    select: { id: true, analysis: VOTING_SELECT },
  });
  const eligible = candidates.filter((c) => !hasSplitVotes(c.analysis)).map((c) => c.id);
  if (eligible.length === 0) {
    throw new AuditDrawError("No exclusions the models agreed on are left to draw.", 409);
  }

  const isSample = input.kind === "SAMPLE";
  const fraction = isSample ? (input.fraction ?? AUDIT_FRACTION) : 1;
  const seed = isSample ? (input.seed ?? newAuditSeed()) : null;
  const picked =
    seed === null
      ? eligible
      : drawSample(eligible, auditSampleSize(eligible.length, fraction), seed);

  return prisma.$transaction(async (tx) => {
    const draw = await tx.auditDraw.create({
      data: {
        studyId,
        importBatchId: input.importBatchId,
        kind: input.kind,
        fraction,
        seed,
        populationSize: eligible.length,
        sampleSize: picked.length,
      },
    });
    await tx.source.updateMany({
      where: { id: { in: picked } },
      data: { auditDrawId: draw.id },
    });
    return draw;
  });
}
