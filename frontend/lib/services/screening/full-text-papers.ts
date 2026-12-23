import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { papersWithoutText } from "@/lib/services/texts/read";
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

/**
 * The papers waiting for the full-text screening whose text is there. A paper whose stored
 * file is known to hold no text (a scan, a locked PDF) is not among them: it waits for a
 * copy with text, or for a person.
 */
export async function fullTextCandidates(
  studyId: string,
  sourceIds?: string[],
): Promise<FullTextSource[]> {
  const [sources, withoutText] = await Promise.all([
    prisma.source.findMany({
      where: { studyId, status: "PENDING", ...(sourceIds ? { id: { in: sourceIds } } : {}) },
      select: FULL_TEXT_SELECT,
      orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
    }),
    papersWithoutText(studyId),
  ]);
  return sources.filter((s) => readyForFullText({ ...s, withoutText: withoutText.has(s.id) }));
}
