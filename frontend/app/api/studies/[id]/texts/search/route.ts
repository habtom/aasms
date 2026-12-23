import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { prisma } from "@/lib/db";
import { searchAsCsv } from "@/lib/services/texts/export";
import type { SearchAnswer } from "@/lib/services/texts/found";
import { parseQuery } from "@/lib/services/texts/query";
import { askQuery, searchStudy } from "@/lib/services/texts/search";

/**
 * The papers of the study in whose text or record the words of `q` stand. `papers` is null
 * when nothing of the query is left to search for; `ignored` says what was left out of it.
 * With ?download=1 the same as a CSV file, with the places the words stand in.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const q = request.nextUrl.searchParams.get("q") ?? "";
    const clauses = parseQuery(q);
    const study = await prisma.study.findUnique({ where: { id: studyId }, select: { id: true } });
    if (!study) return NextResponse.json({ error: "Study not found" }, { status: 404 });

    if (request.nextUrl.searchParams.get("download")) {
      const table = await searchAsCsv(studyId, q);
      if (table === null) {
        return NextResponse.json({ error: "Nothing of this is searched for" }, { status: 400 });
      }
      return new NextResponse(table, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="text-search-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      });
    }

    const asked = await askQuery(clauses);
    const papers = asked.clauses.length > 0 ? await searchStudy(studyId, asked) : null;
    const answer: SearchAnswer = { papers, ignored: asked.ignored, marks: asked.any !== null };
    return NextResponse.json(answer);
  } catch (error) {
    return failure(error, "The search did not work");
  }
}
