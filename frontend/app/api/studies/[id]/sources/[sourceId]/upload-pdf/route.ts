import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { generateStoragePath, initializeBucket, uploadFile } from "@/lib/file-store";
import { screenOneFullText } from "@/lib/services/screening/full-text";
import { FULL_TEXT_SELECT } from "@/lib/services/screening/full-text-papers";

/**
 * Stores a paper's PDF. A paper that waits for its full text is then screened on it;
 * for a paper that is already decided, by a person or on its text, the PDF is only kept.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const found = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: { id: true, status: true, finalDecision: true },
    });
    if (!found) return NextResponse.json({ error: "Source not found" }, { status: 404 });

    const file = (await request.formData()).get("file");
    // A Blob rather than File: the File class differs between runtimes
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "File is required" }, { status: 400 });
    }
    const buffer = Buffer.from(await (file as Blob).arrayBuffer());
    // A PDF may have some bytes before its header, but not many
    if (!buffer.subarray(0, 1024).includes("%PDF-")) {
      return NextResponse.json({ error: "This file is not a PDF." }, { status: 400 });
    }
    await initializeBucket();
    const path = generateStoragePath(studyId, sourceId, ".pdf");
    await uploadFile(path, buffer, {
      "Content-Type": "application/pdf",
      "Original-Filename": (file as File).name || "source.pdf",
    });
    const source = await prisma.source.update({
      where: { id: sourceId },
      data: { storagePath: path, hasPdf: true, needsPdf: false },
      select: FULL_TEXT_SELECT,
    });

    const waits = found.status === "PENDING" && !found.finalDecision;
    const screen = waits && request.nextUrl.searchParams.get("screen") !== "0";
    if (!screen) return NextResponse.json({ stored: true, outcome: null });
    try {
      const outcome = await screenOneFullText(source, currentUser(request.headers)?.id ?? null);
      return NextResponse.json({ stored: true, outcome });
    } catch (error) {
      console.error("[upload-pdf] full-text screening failed", { sourceId, error });
      const why = error instanceof Error ? error.message : "unknown error";
      return NextResponse.json({
        stored: true,
        outcome: null,
        error: `The PDF is stored, but the paper could not be screened on it: ${why}`,
      });
    }
  } catch (error) {
    return failure(error, "The PDF could not be stored and screened");
  }
}
