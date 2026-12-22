import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { createClassificationSet } from "@/lib/services/classification/reference";

const setSchema = z.object({
  name: z.string().max(120).optional(),
  size: z.number().int().min(1).max(10_000),
  seed: z.number().int().min(1).max(2147483647).optional(),
});

/** Draws included papers at random, to be classified a second time. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsed = setSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const set = await createClassificationSet(
      (await params).id,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json({ set }, { status: 201 });
  } catch (error) {
    return failure(error, "The sample could not be drawn");
  }
}
