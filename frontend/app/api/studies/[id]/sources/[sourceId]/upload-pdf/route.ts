import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { FileWithoutText } from "@/lib/api-utils/source-preparation";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { doubtAbout } from "@/lib/services/pdfs/match";
import { storePdf } from "@/lib/services/pdfs/store";
import { screenOneFullText } from "@/lib/services/screening/full-text";
import { FULL_TEXT_SELECT } from "@/lib/services/screening/full-text-papers";
import { NO_MODEL_ASKED, problemInWords } from "@/lib/services/texts/problem";

/**
 * Stores a paper's PDF. A file with another paper on its first pages is not taken before
 * somebody has said that it is right (?sure=1).
 *
 * A paper that waits for its full text is then screened on it, unless ?screen=0; for a paper
 * that is already decided, by a person or on its text, the PDF is only kept. A PDF without
 * text (a scan, a locked file) is kept as well, but no model is asked about it: the answer
 * says so (`withoutText`), and the paper goes on waiting.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const asked = request.nextUrl.searchParams;
    const found = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: FULL_TEXT_SELECT,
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
    const name = (file as File).name || "source.pdf";
    if (asked.get("sure") !== "1") {
      const doubt = await doubtAbout(file, name, found);
      if (doubt) return NextResponse.json({ error: doubt, doubt: true }, { status: 409 });
    }
    const storagePath = await storePdf(found, buffer, { status: "uploaded" }, name);
    const source = { ...found, storagePath, hasPdf: true, needsPdf: false };

    const waits = found.status === "PENDING" && !found.finalDecision;
    if (!waits || asked.get("screen") === "0") {
      return NextResponse.json({ stored: true, outcome: null });
    }
    try {
      const outcome = await screenOneFullText(source, currentUser(request.headers)?.id ?? null);
      return NextResponse.json({ stored: true, outcome });
    } catch (error) {
      if (error instanceof FileWithoutText) {
        return NextResponse.json({
          stored: true,
          outcome: null,
          withoutText: true,
          error: `The PDF is stored, but the paper was not screened on it. ${problemInWords(error.reason)} ${NO_MODEL_ASKED}`,
        });
      }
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
