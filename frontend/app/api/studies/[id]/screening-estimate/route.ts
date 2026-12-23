import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { criteriaOf } from "@/lib/services/screening/criteria";
import { estimateScreening } from "@/lib/services/screening/estimate";
import { setupCheckNow } from "@/lib/services/screening/fixed-setup";

/**
 * What screening papers of this study should cost and how long it should take,
 * before it starts. Body: { stage: "SCREENING", sourceIds } for the title and
 * abstract screening of those papers, or { stage: "FULL_TEXT" } for the full-text
 * screening of every kept paper whose text is stored. No model is called. Where the
 * study has fixed a set-up, `setup.differences` lists what a screening of titles and
 * abstracts started now would do otherwise.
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

    // First what is asked: without criteria there is nothing to estimate, and nothing to start
    const asks = await criteriaOf(studyId);
    const estimate = await estimateScreening(studyId, stage, sourceIds);
    const setup = stage === "SCREENING" ? await setupCheckNow(studyId, asks) : null;
    return NextResponse.json({ ...estimate, asks, setup });
  } catch (error) {
    return failure(error, "Failed to estimate the screening");
  }
}
