import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { mergeCategories } from "@/lib/services/classification/facet-editing";

const mergeSchema = z.object({
  from: z.string(),
  into: z.string(),
  reason: z.string().max(1000).nullable().optional(),
});

/** Puts the papers of one category into another, and removes it. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; facetId: string }> },
) {
  try {
    const { id: studyId, facetId } = await params;
    const parsed = mergeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    await mergeCategories(studyId, facetId, parsed.data, currentUser(request.headers)?.id ?? null);
    return NextResponse.json({ merged: true });
  } catch (error) {
    return failure(error, "The categories were not merged");
  }
}
