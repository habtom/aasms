import { NextRequest, NextResponse } from "next/server";
import { paperRecord } from "@/lib/services/screening/paper-record";

/**
 * One paper with the criteria of its title and abstract screening and every vote on
 * them, for reading it again: of the latest screening, or of the run in ?run=.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const record = await paperRecord(studyId, sourceId, request.nextUrl.searchParams.get("run"));
    if (!record) return NextResponse.json({ error: "Paper not found" }, { status: 404 });
    return NextResponse.json(record);
  } catch (error) {
    console.error("Error loading a screening record:", error);
    return NextResponse.json({ error: "Failed to load the paper" }, { status: 500 });
  }
}
