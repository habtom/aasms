import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { personLabel } from "@/lib/current-user";

/** Notes a change of the scheme or its coding, inside the transaction that makes it. */
export async function noteChange(
  tx: Prisma.TransactionClient,
  change: {
    studyId: string;
    facetId: string | null;
    facetName: string;
    action: string;
    summary: string;
    reason?: string | null;
    before?: unknown;
    by: string | null;
  },
) {
  await tx.schemeChange.create({
    data: {
      studyId: change.studyId,
      facetId: change.facetId,
      facetName: change.facetName,
      action: change.action,
      summary: change.summary.slice(0, 1000),
      reason: change.reason?.trim() || null,
      ...(change.before !== undefined && {
        before: JSON.parse(JSON.stringify(change.before)) as Prisma.InputJsonValue,
      }),
      createdBy: change.by,
    },
  });
}

/** The changes of a study's scheme, or of one facet, the latest first. */
export async function schemeChanges(studyId: string, facetId?: string, take = 200) {
  const changes = await prisma.schemeChange.findMany({
    where: { studyId, ...(facetId ? { facetId } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    select: {
      id: true,
      facetId: true,
      facetName: true,
      action: true,
      summary: true,
      reason: true,
      undoneAt: true,
      createdBy: true,
      createdAt: true,
    },
  });
  return changes.map(({ createdBy, ...change }) => ({
    ...change,
    by: personLabel(createdBy),
    createdAt: change.createdAt.toISOString(),
    undoneAt: change.undoneAt?.toISOString() ?? null,
  }));
}
export type SchemeChangeEntry = Awaited<ReturnType<typeof schemeChanges>>[number];
