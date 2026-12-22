import { randomUUID } from "crypto";
import type { Prisma, SnowballState } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { yearAlone } from "@/lib/publication-year";
import { venueTypeOf } from "@/lib/venue-type";
import { SnowballingError } from "./types";

/**
 * What to do with the papers a round found: leave out those that a basic criterion or
 * their title rules out, and take the others into the screening.
 */

export const PAGE_SIZE = 50;

export const listSchema = z.object({
  state: z.enum(["OPEN", "LEFT_OUT", "KNOWN", "TAKEN"]).default("OPEN"),
  search: z.string().trim().max(200).default(""),
  sort: z.enum(["links", "year", "cited", "title"]).default("links"),
  page: z.coerce.number().int().min(1).default(1),
});
export type ListQuery = z.infer<typeof listSchema>;

async function roundOf(studyId: string, roundId: string) {
  const round = await prisma.snowballRound.findFirst({
    where: { id: roundId, studyId },
    select: { id: true, number: true, importBatchId: true },
  });
  if (!round) throw new SnowballingError("There is no such round.", 404);
  return round;
}

const ORDER: Record<ListQuery["sort"], Prisma.SnowballCandidateOrderByWithRelationInput[]> = {
  // Cited by several of the papers: the likeliest to belong to the topic
  links: [{ links: { _count: "desc" } }, { citedBy: { sort: "desc", nulls: "last" } }],
  year: [{ year: { sort: "desc", nulls: "last" } }],
  cited: [{ citedBy: { sort: "desc", nulls: "last" } }],
  title: [{ title: "asc" }],
};

/** One page of a round's papers, with the papers each was found through. */
export async function listCandidates(studyId: string, roundId: string, query: ListQuery) {
  await roundOf(studyId, roundId);
  const contains = { contains: query.search, mode: "insensitive" as const };
  const where: Prisma.SnowballCandidateWhereInput = {
    roundId,
    state: query.state,
    ...(query.search && {
      OR: [{ title: contains }, { venue: contains }, { abstract: contains }],
    }),
  };
  const [total, papers] = await Promise.all([
    prisma.snowballCandidate.count({ where }),
    prisma.snowballCandidate.findMany({
      where,
      orderBy: [...ORDER[query.sort], { id: "asc" }],
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        title: true,
        authors: true,
        year: true,
        venue: true,
        doi: true,
        abstract: true,
        url: true,
        type: true,
        language: true,
        citedBy: true,
        reason: true,
        sourceId: true,
        source: { select: { status: true, finalDecision: true, screeningVerdict: true } },
        links: {
          select: {
            direction: true,
            contexts: true,
            seed: { select: { source: { select: { id: true, title: true } } } },
          },
        },
      },
    }),
  ]);
  return {
    total,
    page: query.page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    papers: papers.map(({ links, ...paper }) => ({
      ...paper,
      through: links.map((l) => ({
        direction: l.direction,
        contexts: l.contexts,
        sourceId: l.seed.source.id,
        title: l.seed.source.title,
      })),
    })),
  };
}
export type CandidateList = Awaited<ReturnType<typeof listCandidates>>;

/** What the open papers of a round are, for the basic criteria: languages, types, years. */
export async function openPaperKinds(roundId: string) {
  const where = { roundId, state: "OPEN" as const };
  const [languages, types, years, withoutAbstract] = await Promise.all([
    prisma.snowballCandidate.groupBy({ by: ["language"], where, _count: true }),
    prisma.snowballCandidate.groupBy({ by: ["type"], where, _count: true }),
    prisma.snowballCandidate.aggregate({ where, _min: { year: true }, _max: { year: true } }),
    prisma.snowballCandidate.count({ where: { ...where, abstract: null } }),
  ]);
  const sorted = (rows: { value: string | null; papers: number }[]) =>
    rows.sort((a, b) => b.papers - a.papers);
  return {
    languages: sorted(languages.map((l) => ({ value: l.language, papers: l._count }))),
    types: sorted(types.map((t) => ({ value: t.type, papers: t._count }))),
    years: [years._min.year, years._max.year] as [number | null, number | null],
    withoutAbstract,
  };
}

export const changeSchema = z.union([
  z.object({
    action: z.literal("leave_out"),
    ids: z.array(z.string()).min(1),
    reason: z.string().trim().min(1).max(200).default("title"),
  }),
  /** Every open paper of these languages, or of these types */
  z.object({
    action: z.literal("leave_out"),
    by: z.enum(["language", "type"]),
    values: z.array(z.string()).min(1),
  }),
  z.object({ action: z.literal("take_back"), ids: z.array(z.string()).min(1) }),
]);
export type CandidateChange = z.infer<typeof changeSchema>;

/** Leaves papers out, or takes them back to be looked at. Returns how many changed. */
export async function changeCandidates(
  studyId: string,
  roundId: string,
  change: CandidateChange,
  decidedBy: string | null = null,
): Promise<number> {
  await roundOf(studyId, roundId);
  if (change.action === "take_back") {
    const { count } = await prisma.snowballCandidate.updateMany({
      where: { roundId, id: { in: change.ids }, state: "LEFT_OUT" },
      data: { state: "OPEN", reason: null, decidedBy: null },
    });
    return count;
  }
  const open = { roundId, state: "OPEN" as const };
  const { count } = await prisma.snowballCandidate.updateMany({
    where:
      "ids" in change
        ? { ...open, id: { in: change.ids } }
        : { ...open, [change.by]: { in: change.values } },
    data: { state: "LEFT_OUT", reason: "ids" in change ? change.reason : change.by, decidedBy },
  });
  return count;
}

/**
 * Takes every open paper of a round into the study, as an import of its own, where it waits
 * for the title and abstract screening like any other.
 */
export async function takeCandidates(
  studyId: string,
  roundId: string,
): Promise<{ batchId: string; sourceIds: string[] }> {
  const round = await roundOf(studyId, roundId);
  const open = await prisma.snowballCandidate.findMany({ where: { roundId, state: "OPEN" } });
  if (open.length === 0) throw new SnowballingError("No paper is left to take.", 409);
  const sourceIds = open.map(() => randomUUID());

  const batchId = await prisma.$transaction(
    async (tx) => {
      // Papers taken back after an earlier take join the same import
      const batch = round.importBatchId
        ? await tx.importBatch.update({
            where: { id: round.importBatchId },
            data: {
              totalRecords: { increment: open.length },
              newSources: { increment: open.length },
            },
          })
        : await tx.importBatch.create({
            data: {
              studyId,
              fileName: `Snowballing, round ${round.number}`,
              databaseSource: "SNOWBALLING",
              totalRecords: open.length,
              newSources: open.length,
            },
          });
      await tx.source.createMany({
        data: open.map((c, i) => ({
          id: sourceIds[i],
          studyId,
          importBatchId: batch.id,
          type: "PDF" as const,
          sourceCategory: "FORMAL" as const,
          title: c.title,
          authors: c.authors,
          publicationDate: c.publicationDate ?? (c.year ? yearAlone(c.year) : null),
          venue: c.venue,
          venueType: venueTypeOf({ document_type: c.type }, c.venue),
          doi: c.doi,
          abstract: c.abstract,
          sourceOrigins: ["SNOWBALLING"],
          originalUrl: c.url,
          status: "ANALYZING_INCLUSION" as const,
          needsPdf: true,
          metadataExtension: {
            database_source: "SNOWBALLING",
            database_specific: {
              snowballing_round: round.number,
              openalex_id: c.openAlexId,
              semantic_scholar_id: c.semanticScholarId,
              document_type: c.type,
              cited_by: c.citedBy,
            },
          },
        })),
      });
      await tx.$executeRaw`
        UPDATE "SnowballCandidate" AS c
        SET "state" = 'TAKEN', "sourceId" = m.source
        FROM unnest(${open.map((c) => c.id)}::text[], ${sourceIds}::text[]) AS m(candidate, source)
        WHERE c."id" = m.candidate`;
      await tx.snowballRound.update({
        where: { id: round.id },
        data: { importBatchId: batch.id },
      });
      return batch.id;
    },
    { timeout: 60_000 },
  );
  return { batchId, sourceIds };
}

export const STATES: SnowballState[] = ["OPEN", "TAKEN", "LEFT_OUT", "KNOWN"];
