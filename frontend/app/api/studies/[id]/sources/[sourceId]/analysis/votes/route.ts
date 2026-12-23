import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { voteAnswer } from "@/lib/votes";

/**
 * GET /api/studies/[id]/sources/[sourceId]/analysis/votes
 *
 * Every model's vote on every criterion of one paper, of the title and abstract
 * screening and of the full-text analysis (see stage), with the words it rests on and
 * the reply of the model as it came.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;

    // First verify the source exists and belongs to this study
    const source = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      include: {
        analysis: {
          include: {
            votes: {
              where: { superseded: false },
              orderBy: [
                { stage: "asc" },
                { criterionType: "asc" },
                { criterionIndex: "asc" },
                { provider: "asc" },
              ],
            },
          },
        },
      },
    });

    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    if (!source.analysis) {
      return NextResponse.json({ error: "No analysis found for this source" }, { status: 404 });
    }

    const analysis = source.analysis;
    return NextResponse.json({
      data: {
        votingEnabled: analysis.votingEnabled,
        votingSummary: analysis.votingSummary,
        votes: analysis.votes.map((vote) => ({
          id: vote.id,
          stage: vote.stage,
          criterionType: vote.criterionType,
          criterionIndex: vote.criterionIndex,
          criterionText: vote.criterionText,
          provider: vote.provider,
          model: vote.model,
          // The model version the provider says answered, where it says so
          served: vote.served,
          answer: voteAnswer(vote),
          confidence: vote.confidence,
          quote: vote.quote,
          quoteFound: vote.quoteFound,
          reasoning: vote.reasoning,
          error: vote.error,
          // The reply as the model wrote it, which the fields above were read from
          reply: vote.reply,
          runId: vote.runId,
          createdAt: vote.createdAt,
        })),
      },
    });
  } catch (error) {
    console.error("Error fetching voting data:", error);
    return NextResponse.json({ error: "Failed to fetch voting data" }, { status: 500 });
  }
}
