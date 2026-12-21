import { NextRequest, NextResponse } from "next/server";
import { EstimateError, estimateScreening } from "@/lib/services/screening/estimate";

/**
 * What screening papers of this study should cost and how long it should take,
 * before it starts. Body: { stage: "SCREENING", sourceIds } for the title and
 * abstract screening of those papers, or { stage: "FULL_TEXT" } for the full-text
 * analysis of every pending paper ("Screen All Pending"). No model is called.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const body = await request.json().catch(() => null);
    const stage = body?.stage;
    if (stage !== "SCREENING" && stage !== "FULL_TEXT") {
      return NextResponse.json(
        { error: 'stage must be "SCREENING" or "FULL_TEXT"' },
        { status: 400 },
      );
    }
    const sourceIds = body?.sourceIds;
    if (
      sourceIds !== undefined &&
      (!Array.isArray(sourceIds) || sourceIds.some((id) => typeof id !== "string"))
    ) {
      return NextResponse.json({ error: "sourceIds must be a list of ids" }, { status: 400 });
    }
    if (stage === "SCREENING" && (!sourceIds || sourceIds.length === 0)) {
      return NextResponse.json({ error: "No source IDs provided" }, { status: 400 });
    }

    const estimate = await estimateScreening(studyId, stage, sourceIds);
    return NextResponse.json(estimate);
  } catch (error) {
    if (error instanceof EstimateError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error estimating a screening:", error);
    return NextResponse.json({ error: "Failed to estimate the screening" }, { status: 500 });
  }
}
