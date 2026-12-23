import { prisma } from "@/lib/db";
import { publicationYear } from "@/lib/publication-year";
import { toCsv } from "@/lib/services/export/csv";
import { statusWords } from "@/lib/source-groups";
import { MARK_END, MARK_START, placeOf, type FoundPaper } from "./found";
import { parseQuery } from "./query";
import { askQuery, passagesOf, searchStudy } from "./search";

const TEXT = { pdf: "PDF", page: "web page" } as const;
const unmarked = (text: string) => text.replaceAll(MARK_START, "").replaceAll(MARK_END, "");

/**
 * What a search in the texts found, as a table to work through or to keep with the study:
 * one line for each place that the Sources page shows, with the search itself in the first
 * column. Null when nothing of the query is searched for.
 */
export async function searchAsCsv(studyId: string, q: string): Promise<string | null> {
  const asked = await askQuery(parseQuery(q));
  if (asked.clauses.length === 0) return null;
  const found = await searchStudy(studyId, asked);
  const ids = found.map((paper) => paper.id);
  const [papers, passages] = await Promise.all([
    prisma.source.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        title: true,
        authors: true,
        publicationDate: true,
        doi: true,
        status: true,
        finalDecision: true,
        needsPdf: true,
        hasPdf: true,
        screeningVerdict: true,
      },
    }),
    asked.any ? passagesOf(studyId, ids, asked.any) : {},
  ]);
  const byId = new Map(papers.map((paper) => [paper.id, paper]));
  // The papers with the words on most pages first, as on the page
  const inOrder = [...found].sort(
    (a, b) => b.pages - a.pages || byId.get(a.id)!.title.localeCompare(byId.get(b.id)!.title),
  );

  const line = (hit: FoundPaper, where: string, passage: string) => {
    const paper = byId.get(hit.id)!;
    return [
      q.trim(),
      paper.title,
      paper.authors.join("; "),
      publicationYear(paper.publicationDate),
      paper.doi,
      statusWords(paper),
      hit.text ? TEXT[hit.text] : "none",
      hit.pages,
      hit.inRecord ? "yes" : "",
      where,
      passage,
    ];
  };
  const rows = inOrder.flatMap((hit) => {
    const shown = (passages as Awaited<ReturnType<typeof passagesOf>>)[hit.id] ?? [];
    // A paper whose places are not shown still has its line: found in the title, say
    if (shown.length === 0) return [line(hit, hit.inRecord ? "record" : "", "")];
    return shown.map((passage) => line(hit, placeOf(passage), unmarked(passage.text)));
  });
  return toCsv(
    [
      "search",
      "title",
      "authors",
      "year",
      "doi",
      "status",
      "stored_text",
      "pages_with_the_words",
      "in_the_record",
      "where",
      "passage",
    ],
    rows,
  );
}
