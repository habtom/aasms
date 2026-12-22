import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { estimateClassification } from "@/lib/services/classification/estimate";
import { planClassification } from "@/lib/services/classification/plan";
import { runOptionsSchema } from "@/lib/services/classification/run";

/** How many papers a run with these options takes, and what it should cost and last. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = runOptionsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid options" }, { status: 400 });
    }
    const { papers } = await planClassification(studyId, parsed.data);
    const estimate =
      papers.length > 0 ? await estimateClassification(studyId, parsed.data, papers) : null;
    return NextResponse.json({ papers: papers.length, estimate });
  } catch (error) {
    return failure(error, "No estimate could be made");
  }
}
