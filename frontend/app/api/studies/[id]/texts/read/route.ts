import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { readingSchema, startReadingTexts } from "@/lib/services/texts/run";

/**
 * Starts reading the texts of the papers whose PDF or page was not read yet, for the
 * search. It asks no model and goes on after the reply.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = readingSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    const { papers } = await startReadingTexts(studyId, parsed.data);
    return NextResponse.json({ papers }, { status: 202 });
  } catch (error) {
    return failure(error, "The reading of the texts could not be started");
  }
}
