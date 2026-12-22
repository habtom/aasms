import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { classificationOverview } from "@/lib/services/classification/overview";
import { runOptionsSchema, startClassification } from "@/lib/services/classification/run";

type Params = { params: Promise<{ id: string }> };

/** The scheme, how far the classification has come, and its runs. */
export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const overview = await classificationOverview((await params).id);
    if (!overview) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json(overview);
  } catch (error) {
    return failure(error, "The classification could not be loaded");
  }
}

/** Starts classifying papers. The run goes on in the server. */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const parsed = runOptionsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid options" }, { status: 400 });
    }
    const { runId, papers } = await startClassification(
      (await params).id,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json({ runId, papers }, { status: 202 });
  } catch (error) {
    return failure(error, "The classification could not be started");
  }
}
