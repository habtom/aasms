import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { matchPdf } from "@/lib/services/pdfs/match";

/** Says which paper of the study a PDF is. Nothing is stored. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const file = (await request.formData()).get("file");
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "File is required" }, { status: 400 });
    }
    return NextResponse.json(await matchPdf(studyId, file, (file as File).name || "paper.pdf"));
  } catch (error) {
    return failure(error, "The PDF could not be matched with a paper");
  }
}
