import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/current-user";
import { StabilityError, runStabilityCheck } from "@/lib/services/stability/stability-service";

/**
 * Screens the papers of a check that have no second result yet. The screening goes on
 * in the server after this answers; the check shows its progress.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; checkId: string }> },
) {
  try {
    const { id: studyId, checkId } = await params;
    const check = await prisma.stabilityCheck.findFirst({
      where: { id: checkId, studyId },
      select: { id: true },
    });
    if (!check) return NextResponse.json({ error: "No such check" }, { status: 404 });

    const started = await runStabilityCheck(checkId, currentUser(request.headers)?.id ?? null);
    started.done.catch((error) => console.error("[stability] screening failed", error));
    return NextResponse.json({ runId: started.runId, papers: started.papers }, { status: 202 });
  } catch (error) {
    if (error instanceof StabilityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error starting a stability check:", error);
    return NextResponse.json({ error: "Failed to start the screening" }, { status: 500 });
  }
}
