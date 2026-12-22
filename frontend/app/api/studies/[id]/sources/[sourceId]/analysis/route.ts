import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

/** The latest screening of a paper: its verdict on every criterion; null before the first. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const source = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: { analysis: { omit: { extractedText: true } } },
    });
    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }
    const { analysis } = source;
    const inclusionCriteria = (analysis?.inclusionCriteria ?? []) as unknown[];
    const exclusionCriteria = (analysis?.exclusionCriteria ?? []) as unknown[];
    // A paper that was classified without having been screened has a row, but no verdict
    const judged =
      analysis &&
      (analysis.isUserEdited || inclusionCriteria.length + exclusionCriteria.length > 0);
    return NextResponse.json({
      data: judged ? { ...analysis, inclusionCriteria, exclusionCriteria } : null,
    });
  } catch (error) {
    console.error("Error loading a screening result:", error);
    return NextResponse.json({ error: "Failed to load the screening result" }, { status: 500 });
  }
}
