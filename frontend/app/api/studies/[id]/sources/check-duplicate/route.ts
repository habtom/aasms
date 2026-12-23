import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { prisma } from "@/lib/db";
import { DuplicateIndex, normalizeDoi, normalizeTitle } from "@/lib/import-duplicates";
import { isExcluded } from "@/lib/source-groups";

/**
 * Whether a paper is in the study, by the rules of the import: the same DOI however it is
 * written, or the same title. For the Chrome extension, which then attaches the PDF of the
 * page. A paper with the same title and another DOI is named, too: a preprint, most likely.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const { doi, title } = await request.json();
    if (!doi && !title) {
      return NextResponse.json({ error: "Either DOI or title is required" }, { status: 400 });
    }
    const papers = await prisma.source.findMany({
      where: { studyId },
      select: {
        id: true,
        title: true,
        doi: true,
        hasPdf: true,
        status: true,
        finalDecision: true,
        study: { select: { title: true } },
      },
    });
    // The year of a page is often that of its publication online
    const index = new DuplicateIndex(
      papers.map((p) => ({ record: { doi: p.doi, title: p.title, year: null }, item: p })),
    );
    const same = index.find({ doi, title, year: null });
    const words = normalizeTitle(title);
    const paper = same ?? papers.find((p) => words && normalizeTitle(p.title) === words);
    if (!paper) return NextResponse.json({ exists: false });

    return NextResponse.json({
      exists: true,
      needsPdf: !paper.hasPdf,
      excluded: isExcluded(paper),
      // The DOI of the record, when the page names another one
      otherDoi: same ? null : normalizeDoi(paper.doi),
      source: { id: paper.id, title: paper.title, studyTitle: paper.study.title },
    });
  } catch (error) {
    return failure(error, "Failed to check duplicate");
  }
}
