import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import {
  changeFacet,
  facetChangeSchema,
  paperFacets,
} from "@/lib/services/classification/paper-facets";

/** A person confirms or sets where a paper stands on a facet, or gives it back to the tool. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string; facetId: string }> },
) {
  try {
    const { id: studyId, sourceId, facetId } = await params;
    const parsed = facetChangeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid change" }, { status: 400 });
    await changeFacet(
      studyId,
      sourceId,
      facetId,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json(await paperFacets(studyId, sourceId));
  } catch (error) {
    return failure(error, "The change was not saved");
  }
}
