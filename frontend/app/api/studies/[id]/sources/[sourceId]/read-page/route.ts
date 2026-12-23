import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { prisma } from "@/lib/db";
import { takePage } from "@/lib/services/pages/read";
import { hasText } from "@/lib/source-groups";

/**
 * Reads the page of a source that has an address but no text yet, and stores its text, or
 * the PDF that the page names. A source that has its text is left alone: what a screening
 * has read is not replaced.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const source = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: {
        id: true,
        studyId: true,
        originalUrl: true,
        storagePath: true,
        hasPdf: true,
        metadataExtension: true,
      },
    });
    if (!source) return NextResponse.json({ error: "Source not found" }, { status: 404 });
    if (hasText(source)) {
      return NextResponse.json({ error: "This source has its text already" }, { status: 409 });
    }
    if (!source.originalUrl) {
      return NextResponse.json(
        { error: "This source has no address to read. Add one, or upload its PDF." },
        { status: 400 },
      );
    }
    const { status, message, notes } = await takePage(source, source.originalUrl);
    return NextResponse.json({ status, message, notes });
  } catch (error) {
    return failure(error, "The page could not be read");
  }
}
