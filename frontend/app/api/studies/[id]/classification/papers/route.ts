import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { checkQueue } from "@/lib/services/classification/overview";

/** The classified papers, with the facets on which a person is asked. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const queue = await checkQueue((await params).id);
    if (!queue) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json(queue);
  } catch (error) {
    return failure(error, "The classified papers could not be loaded");
  }
}
