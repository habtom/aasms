import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { FileWithoutText } from "@/lib/api-utils/source-preparation";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { screenOneFullText } from "@/lib/services/screening/full-text";
import { screenTitleAndAbstract } from "@/lib/services/screening/screen-one";
import { problemInWords } from "@/lib/services/texts/problem";
import { hasText } from "@/lib/source-groups";

/**
 * Screens a paper that was added by hand, once its metadata are settled: on its text
 * when that is there, otherwise on title and abstract, like an imported paper. A stored
 * file without text (a scan) is no text: the paper is then screened on title and abstract.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const source = await prisma.source.findFirst({ where: { id: sourceId, studyId } });
    if (!source) return NextResponse.json({ error: "Source not found" }, { status: 404 });
    if (source.status !== "READY_FOR_ANALYSIS") {
      return NextResponse.json(
        { error: "Only a paper that is ready to screen can be screened here." },
        { status: 409 },
      );
    }
    const startedBy = currentUser(request.headers)?.id ?? null;
    if (!hasText(source) && !source.abstract) {
      return NextResponse.json(
        { error: "The paper has neither an abstract nor a text to screen." },
        { status: 400 },
      );
    }
    let outcome;
    try {
      outcome = hasText(source)
        ? await screenOneFullText(source, startedBy)
        : await screenTitleAndAbstract(source, startedBy);
    } catch (error) {
      if (!(error instanceof FileWithoutText)) throw error;
      if (!source.abstract) {
        return NextResponse.json(
          {
            error: `The paper has no abstract, and its stored file holds no text to screen. ${problemInWords(error.reason)}`,
          },
          { status: 400 },
        );
      }
      outcome = await screenTitleAndAbstract(source, startedBy);
    }
    const analysis = await prisma.sourceAnalysis.findUnique({ where: { sourceId } });
    return NextResponse.json({ data: analysis, outcome });
  } catch (error) {
    return failure(error, "The paper could not be screened");
  }
}
