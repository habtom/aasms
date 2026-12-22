import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { readyForFullText } from "@/lib/source-groups";

export const FULL_TEXT_SELECT = {
  id: true,
  studyId: true,
  importBatchId: true,
  title: true,
  authors: true,
  abstract: true,
  venue: true,
  doi: true,
  publicationDate: true,
  hasPdf: true,
  storagePath: true,
  needsPdf: true,
  status: true,
  finalDecision: true,
  metadataChosen: true,
  metadataParsed: true,
  metadataExtension: true,
} satisfies Prisma.SourceSelect;
export type FullTextSource = Prisma.SourceGetPayload<{ select: typeof FULL_TEXT_SELECT }>;

/** The papers waiting for the full-text screening whose text is there. */
export async function fullTextCandidates(studyId: string, sourceIds?: string[]) {
  const sources = await prisma.source.findMany({
    where: { studyId, status: "PENDING", ...(sourceIds ? { id: { in: sourceIds } } : {}) },
    select: FULL_TEXT_SELECT,
    orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
  });
  return sources.filter(readyForFullText);
}
