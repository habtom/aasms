import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { searchSchema, startPdfSearch } from "@/lib/services/pdfs/search";

/** Starts looking for free copies of the missing PDFs. It goes on after the reply. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = searchSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    const { papers } = await startPdfSearch(studyId, parsed.data);
    return NextResponse.json({ papers }, { status: 202 });
  } catch (error) {
    return failure(error, "The search for PDFs could not be started");
  }
}
