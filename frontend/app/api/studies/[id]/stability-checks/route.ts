import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/current-user";
import { DEFAULT_STABILITY_SAMPLE, MAX_STABILITY_SAMPLE } from "@/lib/stability";
import {
  StabilityError,
  createStabilityCheck,
  stabilityOverview,
} from "@/lib/services/stability/stability-service";

/** The study's stability checks and the report of one (?check=id, else the newest). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    return NextResponse.json(
      await stabilityOverview(studyId, request.nextUrl.searchParams.get("check")),
    );
  } catch (error) {
    console.error("Error reading the stability checks:", error);
    return NextResponse.json({ error: "Failed to read the stability checks" }, { status: 500 });
  }
}

/** Draws a new sample. Body: { size } (2 to 400, by default 50). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const body = await request.json().catch(() => ({}));
    const size = body?.size === undefined ? DEFAULT_STABILITY_SAMPLE : Number(body.size);
    if (!Number.isInteger(size) || size < 2 || size > MAX_STABILITY_SAMPLE) {
      return NextResponse.json(
        { error: `The sample size must be a whole number from 2 to ${MAX_STABILITY_SAMPLE}.` },
        { status: 400 },
      );
    }
    const check = await createStabilityCheck(
      studyId,
      size,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json(check, { status: 201 });
  } catch (error) {
    if (error instanceof StabilityError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error drawing a stability check:", error);
    return NextResponse.json({ error: "Failed to draw the sample" }, { status: 500 });
  }
}
