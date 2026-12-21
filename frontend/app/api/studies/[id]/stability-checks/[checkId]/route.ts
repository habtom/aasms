import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isStabilityRunning } from "@/lib/services/stability/stability-service";

/** Removes a stability check and its second results; the papers are not touched. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; checkId: string }> },
) {
  const { id: studyId, checkId } = await params;
  if (isStabilityRunning(checkId)) {
    return NextResponse.json({ error: "This check is being screened right now." }, { status: 409 });
  }
  const { count } = await prisma.stabilityCheck.deleteMany({ where: { id: checkId, studyId } });
  if (count === 0) return NextResponse.json({ error: "No such check" }, { status: 404 });
  return NextResponse.json({ removed: count });
}
