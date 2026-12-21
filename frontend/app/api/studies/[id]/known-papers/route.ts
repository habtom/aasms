import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { decodeUpload, parseCsv } from "@/lib/csv";
import { excludingCriteria } from "@/lib/evaluation";
import {
  findKnownPaperColumns,
  matchKnownPapers,
  parseKnownPapers,
  standing,
  summarizeSearchCheck,
} from "@/lib/known-papers";
import { toCsv } from "@/lib/services/export/csv";

/**
 * The search check: the study's known relevant papers, whether the search found each
 * (by DOI, title or the start of the title) and what the screening decided on it.
 * With ?download=1, one CSV row per known paper.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const known = await prisma.knownPaper.findMany({
      where: { studyId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    if (known.length === 0) {
      return NextResponse.json({ papers: [], summary: null });
    }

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
      papers.flatMap((p) =>
        p.source
          ? [
              {
                screeningVerdict: p.source.screeningVerdict,
                status: p.source.status,
                finalDecision: byId.get(p.source.id)!.finalDecision,
              },
            ]
          : [],
      ),
    );

    if (request.nextUrl.searchParams.get("download")) {
      const csv = toCsv(
        [
          "known_title",
          "known_doi",
          "known_year",
          "note",
          "found",
          "matched_by",
          "source_id",
          "title_in_study",
          "screening_verdict",
          "status",
          "standing",
          "excluded_by",
        ],
        papers.map((p) => [
          p.title,
          p.doi,
          p.year,
          p.note,
          p.source ? "yes" : p.match === "ambiguous" ? "ambiguous" : "no",
          p.source ? p.match : null,
          p.source?.id,
          p.source?.title,
          p.source ? (p.source.screeningVerdict ?? "NOT_SCREENED") : null,
          p.source?.status,
          p.source?.standing,
          p.source?.excludedBy.join(" | ") || null,
        ]),
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="search-check.csv"',
        },
      });
    }

    return NextResponse.json({ papers, summary });
  } catch (error) {
    console.error("Error running the search check:", error);
    return NextResponse.json({ error: "Failed to run the search check" }, { status: 500 });
  }
}

/**
 * Stores the study's known relevant papers from a CSV with a Title or DOI column
 * (Year and Note are kept when present). An upload replaces the earlier list.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const form = await request.formData();
    const file = form.get("file");
    // A Blob rather than File: the File class differs between runtimes
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    const rows = parseCsv(decodeUpload(await (file as Blob).arrayBuffer()));
    if (rows.length < 2) {
      return NextResponse.json(
        { error: "The file has no rows below its header." },
        { status: 400 },
      );
    }
    const columns = findKnownPaperColumns(rows[0]);
    if ("error" in columns) {
      return NextResponse.json({ error: columns.error }, { status: 400 });
    }
    const { papers, skipped, repeated } = parseKnownPapers(rows.slice(1), columns);
    if (papers.length === 0) {
      return NextResponse.json(
        { error: "No row of the file has a title or a DOI." },
        { status: 400 },
      );
    }

    await prisma.$transaction([
      prisma.knownPaper.deleteMany({ where: { studyId } }),
      prisma.knownPaper.createMany({ data: papers.map((p) => ({ studyId, ...p })) }),
    ]);
    return NextResponse.json({ saved: papers.length, skipped, repeated });
  } catch (error) {
    console.error("Error storing the known papers:", error);
    return NextResponse.json({ error: "Failed to store the known papers" }, { status: 500 });
  }
}

/** Removes the study's known papers. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: studyId } = await params;
  const { count } = await prisma.knownPaper.deleteMany({ where: { studyId } });
  return NextResponse.json({ removed: count });
}
