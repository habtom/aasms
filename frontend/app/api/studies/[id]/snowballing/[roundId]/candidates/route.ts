import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import {
  changeCandidates,
  changeSchema,
  listCandidates,
  listSchema,
} from "@/lib/services/snowballing/candidates";

type Params = { params: Promise<{ id: string; roundId: string }> };

/** One page of the papers a round found (?state=, search=, sort=, page=). */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, roundId } = await params;
    const query = listSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!query.success) return NextResponse.json({ error: "Invalid list" }, { status: 400 });
    return NextResponse.json(await listCandidates(studyId, roundId, query.data));
  } catch (error) {
    return failure(error, "The papers could not be loaded");
  }
}

/** Leaves papers out, one by one or by a basic criterion, or takes them back. */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const { id: studyId, roundId } = await params;
    const change = changeSchema.safeParse(await request.json().catch(() => null));
    if (!change.success) return NextResponse.json({ error: "Invalid change" }, { status: 400 });
    const changed = await changeCandidates(
      studyId,
      roundId,
      change.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json({ changed });
  } catch (error) {
    return failure(error, "The change was not saved");
  }
}
