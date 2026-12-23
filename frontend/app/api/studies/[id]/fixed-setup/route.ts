import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import {
  fixSetup,
  fixedSetupOverview,
  liftSetup,
  takeSetup,
} from "@/lib/services/screening/fixed-setup";

type Params = { params: Promise<{ id: string }> };

/**
 * The set-up the study has fixed for the screening of titles and abstracts, the fixes
 * before it, and what a screening started now would do otherwise (`now.differences`).
 * While nothing is fixed, `elsewhere` lists what other studies have fixed.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const { id: studyId } = await params;
    return NextResponse.json(await fixedSetupOverview(studyId));
  } catch (error) {
    return failure(error, "Failed to read the fixed set-up");
  }
}

/**
 * Fixes the set-up of a run of this study (body: { runId, note? }), or takes over the
 * set-up that another study has fixed (body: { fixId }, as `elsewhere` lists them).
 */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId } = await params;
    const body = await request.json().catch(() => null);
    const by = currentUser(request.headers)?.id ?? null;
    if (typeof body?.fixId === "string" && body.fixId) {
      return NextResponse.json(
        { fixed: await takeSetup(studyId, body.fixId, by) },
        { status: 201 },
      );
    }
    if (typeof body?.runId !== "string" || !body.runId) {
      return NextResponse.json(
        { error: "runId names the run to fix, or fixId the set-up of another study to take over" },
        { status: 400 },
      );
    }
    const fixed = await fixSetup(
      studyId,
      body.runId,
      by,
      typeof body.note === "string" ? body.note : null,
    );
    return NextResponse.json({ fixed }, { status: 201 });
  } catch (error) {
    return failure(error, "Failed to fix the set-up");
  }
}

/** Lifts the fix in force; it stays on record. */
export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId } = await params;
    await liftSetup(studyId, currentUser(request.headers)?.id ?? null);
    return NextResponse.json({ fixed: null });
  } catch (error) {
    return failure(error, "Failed to lift the fixed set-up");
  }
}
