import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { codingState, codingStep, codingStepSchema } from "@/lib/services/classification/coding";

type Params = { params: Promise<{ id: string; facetId: string }> };

/** The concepts of an open facet, its categories, and what was done with them. */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, facetId } = await params;
    return NextResponse.json(await codingState(studyId, facetId));
  } catch (error) {
    return failure(error, "The coding could not be loaded");
  }
}

/** One step of the coding; answers with the state after it. */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, facetId } = await params;
    const parsed = codingStepSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    await codingStep(studyId, facetId, parsed.data, currentUser(request.headers)?.id ?? null);
    return NextResponse.json(await codingState(studyId, facetId));
  } catch (error) {
    return failure(error, "The step was not saved");
  }
}
