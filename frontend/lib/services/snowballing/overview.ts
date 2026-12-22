import { prisma } from "@/lib/db";
import { personLabel } from "@/lib/current-user";
import { publicationYear } from "@/lib/publication-year";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { citationMatrix, efficiency } from "@/lib/snowballing";
import { INCLUDED_WHERE, isExcluded, isIncluded } from "@/lib/source-groups";
import { openPaperKinds } from "./candidates";

/** Author names as the indexes write them, without case, dots and order: a rough match. */
const authorKey = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .sort()
    .join(" ");

/** Everything the Snowballing page shows. */
export async function snowballingOverview(studyId: string) {
  const [study, included, rounds, links] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { title: true, status: true } }),
    prisma.source.findMany({
      where: { studyId, ...INCLUDED_WHERE },
      orderBy: [{ publicationDate: "desc" }, { title: "asc" }],
      select: {
        id: true,
        title: true,
        authors: true,
        venue: true,
        doi: true,
        publicationDate: true,
        fullTextVerdict: true,
        finalDecision: true,
        _count: { select: { snowballSeeds: true } },
      },
    }),
    prisma.snowballRound.findMany({
      where: { studyId },
      orderBy: { number: "asc" },
      include: {
        seeds: {
          select: {
            sourceId: true,
            lookedUpAt: true,
            error: true,
            problems: true,
            referenceCount: true,
            citationCount: true,
            source: { select: { title: true } },
          },
        },
      },
    }),
    citationLinks(studyId),
  ]);
  if (!study) return null;
  const running = liveScreeningRuns(studyId, Date.now(), "snowballing").length > 0;

  const summaries = await Promise.all(
    rounds.map(async ({ seeds, startedBy, ...round }) => {
      const [states, taken, ...examinedBy] = await Promise.all([
        prisma.snowballCandidate.groupBy({
          by: ["state"],
          where: { roundId: round.id },
          _count: true,
        }),
        prisma.snowballCandidate.findMany({
          where: { roundId: round.id, state: "TAKEN" },
          select: {
            source: { select: { status: true, finalDecision: true } },
            links: { select: { direction: true } },
          },
        }),
        ...(["BACKWARD", "FORWARD"] as const).map((direction) =>
          prisma.snowballCandidate.count({
            where: {
              roundId: round.id,
              state: { not: "KNOWN" },
              links: { some: { direction } },
            },
          }),
        ),
      ]);
      const count = (state: string) => states.find((s) => s.state === state)?._count ?? 0;
      const includedPapers = taken.filter((t) => t.source && isIncluded(t.source));
      const examined = count("OPEN") + count("LEFT_OUT") + count("TAKEN");
      const by = (direction: "BACKWARD" | "FORWARD", examinedHere: number) => {
        const found = includedPapers.filter((t) => t.links.some((l) => l.direction === direction));
        return {
          examined: examinedHere,
          included: found.length,
          efficiency: efficiency(found.length, examinedHere),
        };
      };
      return {
        ...round,
        startedAt: round.startedAt.toISOString(),
        startedByName: personLabel(startedBy),
        seeds: {
          total: seeds.length,
          done: seeds.filter((s) => s.lookedUpAt).length,
          failed: seeds.filter((s) => !s.lookedUpAt && s.error).length,
        },
        /** Where the lists may not be complete, for the person to go through by hand */
        problems: seeds
          .filter((s) => s.error || s.problems.length > 0)
          .map((s) => ({
            sourceId: s.sourceId,
            title: s.source.title,
            text: s.error ?? s.problems.join(" "),
            failed: Boolean(s.error && !s.lookedUpAt),
          })),
        found: examined + count("KNOWN"),
        known: count("KNOWN"),
        examined,
        open: count("OPEN"),
        leftOut: count("LEFT_OUT"),
        taken: taken.length,
        /** Taken, but neither included nor excluded yet: the next round waits for them */
        undecided: taken.filter((t) => t.source && !isIncluded(t.source) && !isExcluded(t.source))
          .length,
        included: includedPapers.length,
        efficiency: efficiency(includedPapers.length, examined),
        // Without those left out on their record, as Wohlin also reports it (Section 4.6)
        efficiencyOfRead: efficiency(includedPapers.length, taken.length),
        backwardFound: by("BACKWARD", examinedBy[0]),
        forwardFound: by("FORWARD", examinedBy[1]),
      };
    }),
  );
  const last = summaries.at(-1) ?? null;

  const papers = included.map((p) => ({
    id: p.id,
    title: p.title,
    year: publicationYear(p.publicationDate),
  }));
  const matrix = citationMatrix(papers, links);
  const authors = new Map<string, { name: string; papers: number }>();
  for (const paper of included) {
    for (const name of new Set(paper.authors)) {
      const key = authorKey(name);
      if (!key) continue;
      const known = authors.get(key) ?? { name, papers: 0 };
      authors.set(key, { name: known.name, papers: known.papers + 1 });
    }
  }
  const years = papers.map((p) => p.year).filter((y): y is number => y !== null);

  // Papers that no round has gone out from yet: the start set, or what the last round added
  const starts = included
    .filter((p) => p._count.snowballSeeds === 0)
    .map((p) => ({
      id: p.id,
      title: p.title,
      year: publicationYear(p.publicationDate),
      venue: p.venue,
      doi: p.doi,
      /** Included without its full text having been read by the tool or a person's word */
      onAbstractOnly: p.fullTextVerdict === null && p.finalDecision === null,
    }));

  return {
    study,
    running,
    included: papers.length,
    starts,
    diversity: {
      years: years.length ? ([Math.min(...years), Math.max(...years)] as const) : null,
      venues: new Set(included.map((p) => p.venue?.trim().toLowerCase()).filter(Boolean)).size,
      authors: authors.size,
    },
    rounds: summaries,
    kinds: last && last.open > 0 ? await openPaperKinds(last.id) : null,
    /** Everything has been gone through, and the last round added nothing (Wohlin, 3.3) */
    complete:
      last !== null &&
      !running &&
      last.open === 0 &&
      last.undecided === 0 &&
      last.seeds.done === last.seeds.total &&
      starts.length === 0,
    activeAuthors: [...authors.values()]
      .filter((a) => a.papers > 1)
      .sort((a, b) => b.papers - a.papers || a.name.localeCompare(b.name))
      .slice(0, 20),
    /** Included papers that hang together by citations; those outside the largest group */
    groups: matrix.groups.length,
    citations: { present: matrix.citations, possible: matrix.possible },
    unfounded: await foundThroughExcluded(studyId),
  };
}
export type SnowballingOverview = NonNullable<Awaited<ReturnType<typeof snowballingOverview>>>;

/** Who cites whom among the papers of the study, as the rounds found it. */
export async function citationLinks(studyId: string): Promise<[string, string][]> {
  const links = await prisma.snowballLink.findMany({
    where: { seed: { round: { studyId } }, candidate: { sourceId: { not: null } } },
    select: {
      direction: true,
      seed: { select: { sourceId: true } },
      candidate: { select: { sourceId: true } },
    },
  });
  return links.map(({ direction, seed, candidate }) =>
    direction === "BACKWARD"
      ? [seed.sourceId, candidate.sourceId!]
      : [candidate.sourceId!, seed.sourceId],
  );
}

/**
 * Included papers that were found only through papers which are out by now. "Only papers
 * found through included papers should be used in the analysis" (Wohlin 2014, 3.2.3).
 */
async function foundThroughExcluded(studyId: string) {
  const taken = await prisma.snowballCandidate.findMany({
    where: { round: { studyId }, state: "TAKEN", source: INCLUDED_WHERE },
    select: {
      source: { select: { id: true, title: true } },
      links: {
        select: { seed: { select: { source: { select: { status: true, finalDecision: true } } } } },
      },
    },
  });
  return taken
    .filter((t) => t.links.every((l) => !isIncluded(l.seed.source)))
    .map((t) => t.source!);
}
