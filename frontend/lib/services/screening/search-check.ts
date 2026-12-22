import { prisma } from "@/lib/db";
import { excludingCriteria } from "@/lib/evaluation";
import { matchKnownPapers, standing, summarizeSearchCheck } from "@/lib/known-papers";

/**
 * The search check: the study's known relevant papers, whether the search found each (by
 * DOI, title or the start of the title) and what the screening decided on it.
 */
export async function searchCheck(studyId: string) {
  const known = await prisma.knownPaper.findMany({
    where: { studyId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (known.length === 0) return { papers: [], summary: null };

  const studyPapers = await prisma.source.findMany({
    where: { studyId },
    select: { id: true, doi: true, title: true },
  });
  const matches = matchKnownPapers(known, studyPapers);
  const foundIds = [...matches.values()].flatMap((m) => ("sourceId" in m ? [m.sourceId] : []));
  const found = await prisma.source.findMany({
    where: { id: { in: foundIds } },
    select: {
      id: true,
      title: true,
      doi: true,
      status: true,
      screeningVerdict: true,
      finalDecision: true,
      analysis: { select: { inclusionCriteria: true, exclusionCriteria: true } },
    },
  });
  const byId = new Map(found.map((s) => [s.id, s]));

  const papers = known.map((paper) => {
    const match = matches.get(paper.id)!;
    const source = "sourceId" in match ? byId.get(match.sourceId) : undefined;
    return {
      id: paper.id,
      title: paper.title,
      doi: paper.doi,
      year: paper.year,
      note: paper.note,
      match: match.how,
      candidates: match.how === "ambiguous" ? match.candidates : undefined,
      source: source
        ? {
            id: source.id,
            title: source.title,
            status: source.status,
            screeningVerdict: source.screeningVerdict,
            standing: standing(source),
            excludedBy:
              standing(source) === "excluded"
                ? excludingCriteria(source.analysis).map((c) => c.criterion)
                : [],
          }
        : null,
    };
  });
  const summary = summarizeSearchCheck(
    [...matches.values()],
    papers.flatMap((p) => (p.source ? [byId.get(p.source.id)!] : [])),
  );
  return { papers, summary };
}
