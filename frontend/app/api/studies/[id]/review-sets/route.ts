import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/current-user";
import { createReviewSet, ReadingError } from "@/lib/services/reading/reading-service";

const setSchema = z.object({
  name: z.string().max(120).optional(),
  /** Papers in a random sample; all papers when left out */
  size: z.number().int().min(1).nullable().optional(),
  seed: z.number().int().min(1).max(2147483647).optional(),
});

/** Makes a set of papers for reviewers to read on their own: all of them or a sample. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: studyId } = await params;
  const parsed = setSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    const set = await createReviewSet(
      studyId,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json({ set }, { status: 201 });
  } catch (error) {
    if (error instanceof ReadingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error making a review set:", error);
    return NextResponse.json({ error: "Failed to make the set" }, { status: 500 });
  }
}
