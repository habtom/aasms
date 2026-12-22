import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { snowballingOverview } from "@/lib/services/snowballing/overview";
import { roundSchema, startRound } from "@/lib/services/snowballing/rounds";

/** The rounds of snowballing so far, and what the next one would start from. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const overview = await snowballingOverview(studyId);
    if (!overview) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json(overview);
  } catch (error) {
    return failure(error, "The snowballing could not be loaded");
  }
}

/** Starts a round. The look-up goes on in the server after the reply. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = roundSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.errors[0].message }, { status: 400 });
    }
    const started = await startRound(
      studyId,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json({ roundId: started.roundId, papers: started.papers }, { status: 202 });
  } catch (error) {
    return failure(error, "The round could not be started");
  }
}
