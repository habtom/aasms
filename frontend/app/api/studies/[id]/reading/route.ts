import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/current-user";
import { readingOverview } from "@/lib/services/reading/reading-service";

/** What there is to read: the papers the tool left open and the reviewers' sets. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const overview = await readingOverview(studyId);
    if (!overview) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json({ ...overview, me: currentUser(request.headers)?.name ?? null });
  } catch (error) {
    console.error("Error loading the reading overview:", error);
    return NextResponse.json({ error: "Failed to load the papers to read" }, { status: 500 });
  }
}
