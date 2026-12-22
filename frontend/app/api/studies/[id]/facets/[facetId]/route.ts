import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import {
  deleteFacet,
  facetInputSchema,
  NeedsConsent,
  saveFacet,
} from "@/lib/services/classification/facet-editing";

type Params = { params: Promise<{ id: string; facetId: string }> };

const how = (request: NextRequest) => ({
  force: request.nextUrl.searchParams.get("force") === "1",
  by: currentUser(request.headers)?.id ?? null,
});

/** 409 with `papers` when papers would lose their place; the same request with ?force=1 does it. */
function answer(error: unknown, fallback: string) {
  if (error instanceof NeedsConsent) {
    return NextResponse.json({ error: error.message, papers: error.papers }, { status: 409 });
  }
  return failure(error, fallback);
}

/** Changes a facet and its categories, all or nothing. */
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, facetId } = await params;
    const parsed = facetInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    await saveFacet(studyId, facetId, parsed.data, how(request));
    return NextResponse.json({ id: facetId });
  } catch (error) {
    return answer(error, "The facet was not saved");
  }
}

/** Removes a facet with everything found on it. */
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, facetId } = await params;
    await deleteFacet(studyId, facetId, how(request));
    return NextResponse.json({ success: true });
  } catch (error) {
    return answer(error, "The facet was not removed");
  }
}
