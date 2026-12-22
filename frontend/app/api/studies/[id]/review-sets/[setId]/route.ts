import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { readingCriteria, reviewSetFor } from "@/lib/services/reading/reading-service";

type Params = { params: Promise<{ id: string; setId: string }> };

/** One reviewer's papers of a set (?rater=), in order, with their own decisions only. */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, setId } = await params;
    const rater = request.nextUrl.searchParams.get("rater")?.trim();
    if (!rater) return NextResponse.json({ error: "Say who reads" }, { status: 400 });
    const [set, criteria] = await Promise.all([
      reviewSetFor(studyId, setId, rater),
      readingCriteria(studyId),
    ]);
    if (!set) return NextResponse.json({ error: "Set not found" }, { status: 404 });
    return NextResponse.json({ set, criteria });
  } catch (error) {
    console.error("Error loading a review set:", error);
    return NextResponse.json({ error: "Failed to load the set" }, { status: 500 });
  }
}

/** Removes a set. The decisions people made on its papers stay. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id: studyId, setId } = await params;
  const { count } = await prisma.reviewSet.deleteMany({ where: { id: setId, studyId } });
  return NextResponse.json({ removed: count });
}
