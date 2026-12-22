import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { prisma } from "@/lib/db";
import { classificationSetFor } from "@/lib/services/classification/reference";

type Params = { params: Promise<{ id: string; setId: string }> };

/** One person's papers of a sample (?rater=), with their own answers only. */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, setId } = await params;
    const rater = request.nextUrl.searchParams.get("rater")?.trim();
    if (!rater) return NextResponse.json({ error: "Say who classifies" }, { status: 400 });
    const set = await classificationSetFor(studyId, setId, rater);
    if (!set) return NextResponse.json({ error: "Sample not found" }, { status: 404 });
    return NextResponse.json({ set });
  } catch (error) {
    return failure(error, "The sample could not be loaded");
  }
}

/** Removes a sample. The answers people gave on its papers stay. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id: studyId, setId } = await params;
  const { count } = await prisma.reviewSet.deleteMany({
    where: { id: setId, studyId, purpose: "CLASSIFICATION" },
  });
  return NextResponse.json({ removed: count });
}
