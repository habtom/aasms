import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { textsOverview } from "@/lib/services/texts/overview";

/** How much of the study's texts the search can see: read, still to read, without text. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const overview = await textsOverview(studyId);
    if (!overview) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json(overview);
  } catch (error) {
    return failure(error, "The state of the texts could not be loaded");
  }
}
