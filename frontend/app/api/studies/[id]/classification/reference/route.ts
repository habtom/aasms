import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { currentUser } from "@/lib/current-user";
import { prisma } from "@/lib/db";
import { referenceSchema, saveReference } from "@/lib/services/classification/reference";

type Params = { params: Promise<{ id: string }> };

/** Stores where a person places one paper, without having seen anyone else's answer. */
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const parsed = referenceSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid answers" }, { status: 400 });
    await saveReference((await params).id, parsed.data, currentUser(request.headers)?.id ?? null);
    return NextResponse.json({ saved: true });
  } catch (error) {
    return failure(error, "The answers were not saved");
  }
}

/** Removes everything one person answered (?rater=). */
export async function DELETE(request: NextRequest, { params }: Params) {
  const { id: studyId } = await params;
  const rater = request.nextUrl.searchParams.get("rater");
  if (!rater) return NextResponse.json({ error: "Say whose answers to remove" }, { status: 400 });
  const { count } = await prisma.referenceClassification.deleteMany({ where: { studyId, rater } });
  return NextResponse.json({ removed: count });
}
