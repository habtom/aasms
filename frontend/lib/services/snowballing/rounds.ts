import { randomUUID } from "crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { askPythonService } from "@/lib/api-utils/source-preparation";
import { prisma } from "@/lib/db";
import { parsePublicationDate, publicationYear } from "@/lib/publication-year";
import { reserveRun } from "@/lib/screening-runs";
import { workInBackground } from "@/lib/services/screening/background-run";
import { WorkIndex, type LeftOutReason } from "@/lib/snowballing";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import { SnowballingError, type FoundRecord, type LookUpReply } from "./types";

/**
 * A round of snowballing (Wohlin 2014): it goes out from papers that are included, looks up
 * what they cite and what cites them, and keeps every paper it finds, once, with the papers
 * it was found through. One round is finished before the next one starts, so that it can be
 * told how each paper came into the study.
 */

export const roundSchema = z
  .object({
    sourceIds: z.array(z.string()).min(1, "Choose at least one paper to start from."),
    backward: z.boolean().default(true),
    forward: z.boolean().default(true),
    yearFrom: z.number().int().min(1900).max(2100).nullable().default(null),
    yearTo: z.number().int().min(1900).max(2100).nullable().default(null),
  })
  .refine((r) => r.backward || r.forward, "Choose references, citations, or both.")
  .refine(
    (r) => r.yearFrom === null || r.yearTo === null || r.yearFrom <= r.yearTo,
    "The first year is after the last one.",
  );
export type RoundInput = z.infer<typeof roundSchema>;

// Papers looked up at the same time; the services allow only a few calls a second
const CONCURRENCY = 2;

/** Starts a round from included papers. The look-up goes on in the server. */
export async function startRound(
  studyId: string,
  input: RoundInput,
  startedBy: string | null = null,
): Promise<{ roundId: string; papers: number; done: Promise<unknown> }> {
  const release = reserveRun(studyId, "snowballing");
  if (!release) throw new SnowballingError("A look-up of this study is running already.", 409);
  try {
    const last = await prisma.snowballRound.findFirst({
      where: { studyId },
      orderBy: { number: "desc" },
      select: { number: true, _count: { select: { candidates: { where: { state: "OPEN" } } } } },
    });
    if (last && last._count.candidates > 0) {
      const n = last._count.candidates;
      throw new SnowballingError(
        `Round ${last.number} still has ${n} ${n === 1 ? "paper" : "papers"} to look at. ` +
          "Finish it first, so that it stays clear how each paper came into the study.",
        409,
      );
    }
    const sources = await prisma.source.findMany({
      where: { studyId, id: { in: input.sourceIds }, ...INCLUDED_WHERE },
      select: { id: true },
    });
    if (sources.length < new Set(input.sourceIds).size) {
      throw new SnowballingError(
        "Snowballing starts from included papers only. Some of these are not included (any more).",
        409,
      );
    }
    const round = await prisma.snowballRound.create({
      data: {
        studyId,
        number: (last?.number ?? 0) + 1,
        backward: input.backward,
        forward: input.forward,
        yearFrom: input.yearFrom,
        yearTo: input.yearTo,
        startedBy,
        seeds: { create: sources.map((s) => ({ sourceId: s.id })) },
      },
      select: { id: true },
    });
    return { roundId: round.id, ...(await lookUp(studyId, round.id)) };
  } finally {
    release();
  }
}

/** Looks up the papers of a round that were not reached, or failed. */
export async function continueRound(studyId: string, roundId: string) {
  const release = reserveRun(studyId, "snowballing");
  if (!release) throw new SnowballingError("A look-up of this study is running already.", 409);
  try {
    const round = await prisma.snowballRound.findFirst({
      where: { id: roundId, studyId },
      select: { id: true },
    });
    if (!round) throw new SnowballingError("There is no such round.", 404);
    const started = await lookUp(studyId, roundId);
    if (started.papers === 0) {
      throw new SnowballingError("Every paper of this round has been looked up.", 409);
    }
    return started;
  } finally {
    release();
  }
}

/** Takes back the last round, as long as none of its papers went into the screening. */
export async function removeRound(studyId: string, roundId: string): Promise<void> {
  const release = reserveRun(studyId, "snowballing");
  if (!release) throw new SnowballingError("Stop the look-up first.", 409);
  try {
    const last = await prisma.snowballRound.findFirst({
      where: { studyId },
      orderBy: { number: "desc" },
      select: { id: true, _count: { select: { candidates: { where: { state: "TAKEN" } } } } },
    });
    if (!last || last.id !== roundId) {
      throw new SnowballingError("Only the last round can be taken back.", 409);
    }
    if (last._count.candidates > 0) {
      throw new SnowballingError("Papers of this round are in the screening already.", 409);
    }
    await prisma.snowballRound.delete({ where: { id: roundId } });
  } finally {
    release();
  }
}

/** What a round knows when it judges a paper: what is in the study, and earlier rounds. */
async function memory(studyId: string, roundId: string) {
  const record = { title: true, doi: true } as const;
  const [sources, before, found] = await Promise.all([
    prisma.source.findMany({
      where: { studyId },
      select: { id: true, ...record, publicationDate: true },
    }),
    prisma.snowballCandidate.findMany({
      where: { round: { studyId, id: { not: roundId } }, state: "LEFT_OUT" },
      select: { id: true, ...record, year: true },
    }),
    prisma.snowballCandidate.findMany({
      where: { roundId },
      select: { id: true, ...record, year: true },
    }),
  ]);
  const index = (list: { id: string; title: string; doi: string | null; year: number | null }[]) =>
    new WorkIndex(list.map((item) => ({ record: item, item: item.id })));
  return {
    study: index(
      sources.map(({ publicationDate, ...s }) => ({
        ...s,
        year: publicationYear(publicationDate),
      })),
    ),
    leftOut: index(before),
    round: index(found),
  };
}

async function lookUp(studyId: string, roundId: string) {
  const round = await prisma.snowballRound.findUniqueOrThrow({
    where: { id: roundId },
    include: {
      seeds: {
        where: { lookedUpAt: null },
        include: { source: { select: { id: true, title: true, doi: true } } },
      },
    },
  });
  const known = await memory(studyId, roundId);
  // One reply is stored after the other, so that a paper two of them name becomes one
  let storing: Promise<unknown> = Promise.resolve();
  const done = workInBackground({
    runId: randomUUID(),
    studyId,
    kind: "snowballing",
    items: round.seeds,
    idOf: (seed) => seed.sourceId,
    concurrency: CONCURRENCY,
    handle: async (seed) => {
      try {
        const reply = await askPythonService<LookUpReply>(
          "/api/citations/look-up",
          {
            doi: seed.source.doi,
            title: seed.source.title,
            backward: round.backward,
            forward: round.forward,
            year_from: round.yearFrom,
            year_to: round.yearTo,
          },
          null,
        );
        const stored = storing.then(() => store(round, seed, reply, known));
        storing = stored.catch(() => {});
        await stored;
      } catch (error) {
        const why = error instanceof Error ? error.message : "unknown error";
        await prisma.snowballSeed.update({ where: { id: seed.id }, data: { error: why } });
      }
    },
  });
  return { papers: round.seeds.length, done };
}

/** A paper that is left out by a basic criterion, before anybody looks at it. */
function basicReason(
  record: FoundRecord,
  round: { yearFrom: number | null; yearTo: number | null },
): LeftOutReason | null {
  if (record.year !== null) {
    if (round.yearFrom !== null && record.year < round.yearFrom) return "year";
    if (round.yearTo !== null && record.year > round.yearTo) return "year";
  }
  return record.retracted ? "retracted" : null;
}

/** Stores what one paper cites and what cites it: every paper once, and every link. */
async function store(
  round: { id: string; yearFrom: number | null; yearTo: number | null },
  seed: { id: string; sourceId: string },
  reply: LookUpReply,
  known: Awaited<ReturnType<typeof memory>>,
) {
  const added: { record: FoundRecord; id: string }[] = [];
  const fresh = new WorkIndex<string>();
  const candidates: Prisma.SnowballCandidateCreateManyInput[] = [];
  const links: Prisma.SnowballLinkCreateManyInput[] = [];
  const count = { BACKWARD: 0, FORWARD: 0 };

  for (const direction of ["BACKWARD", "FORWARD"] as const) {
    for (const record of direction === "BACKWARD" ? reply.references : reply.citations) {
      const sourceId = known.study.find(record);
      // Some lists name the paper itself, for example its own preprint
      if (sourceId === seed.sourceId) continue;
      count[direction]++;
      let id = known.round.find(record) ?? fresh.find(record);
      if (!id) {
        id = randomUUID();
        const reason = known.leftOut.find(record) ? "seen" : basicReason(record, round);
        candidates.push({
          id,
          roundId: round.id,
          state: sourceId ? "KNOWN" : reason ? "LEFT_OUT" : "OPEN",
          reason: sourceId ? null : reason,
          sourceId,
          title: record.title,
          authors: record.authors,
          year: record.year,
          publicationDate: parsePublicationDate(record.publication_date ?? undefined),
          venue: record.venue,
          doi: record.doi,
          abstract: record.abstract,
          url: record.url,
          type: record.type,
          language: record.language,
          retracted: record.retracted,
          citedBy: record.cited_by,
          openAlexId: record.openalex_id,
          semanticScholarId: record.semantic_scholar_id,
        });
        added.push({ record, id });
        fresh.add(record, id);
      }
      links.push({ candidateId: id, seedId: seed.id, direction, contexts: record.contexts });
    }
  }
  await prisma.$transaction([
    prisma.snowballCandidate.createMany({ data: candidates }),
    prisma.snowballLink.createMany({ data: links, skipDuplicates: true }),
    prisma.snowballSeed.update({
      where: { id: seed.id },
      data: {
        lookedUpAt: new Date(),
        referenceCount: count.BACKWARD,
        citationCount: count.FORWARD,
        problems: reply.problems,
        error: null,
        details: JSON.parse(JSON.stringify(reply.services)) as Prisma.InputJsonObject,
      },
    }),
  ]);
  // Known to the next replies only once it is in the database
  for (const { record, id } of added) known.round.add(record, id);
}
