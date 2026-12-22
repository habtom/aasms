import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { startFullTextScreening } from "@/lib/services/screening/full-text";

/**
 * Starts the full-text screening of the papers that wait for it and whose text is there.
 * It goes on in the server; GET runs/live tells how far it is.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const body = await request.json().catch(() => ({}));
    const { runId, papers } = await startFullTextScreening(studyId, {
      sourceIds: Array.isArray(body?.sourceIds) ? body.sourceIds : undefined,
      startedBy: currentUser(request.headers)?.id ?? null,
    });
    return NextResponse.json({ runId, papers }, { status: 202 });
  } catch (error) {
    return failure(error, "The full-text screening could not be started");
  }
}
