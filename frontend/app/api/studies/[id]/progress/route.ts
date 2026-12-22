import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { studyProgress } from "@/lib/services/study/progress-service";

/** How far the study is, step by step, and what comes next. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const steps = await studyProgress((await params).id);
    if (!steps) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json({ steps });
  } catch (error) {
    return failure(error, "The study's progress could not be worked out");
  }
}
