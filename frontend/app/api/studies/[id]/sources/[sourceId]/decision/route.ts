import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/current-user";
import { personReadingChange } from "@/lib/api-utils/person-decisions";

const decisionSchema = z.object({
  decision: z.enum(["INCLUDE", "UNCERTAIN", "EXCLUDE"]),
  reason: z.string().max(40).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
});

/**
 * A person settles a paper on its title and abstract, e.g. one the tool left open:
 * included and uncertain papers go on to the full text, excluded ones are out.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const parsed = decisionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid decision" }, { status: 400 });
    }
    const source = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: { id: true, status: true, hasPdf: true },
    });
    if (!source) return NextResponse.json({ error: "Paper not found" }, { status: 404 });

    const { decision, reason, note } = parsed.data;
    const updated = await prisma.source.update({
      where: { id: sourceId },
      data: personReadingChange(
        source,
        decision,
        { reason: reason?.trim(), note: note?.trim() },
        currentUser(request.headers)?.id ?? null,
      ),
      select: { id: true, status: true, finalDecision: true },
    });
    return NextResponse.json({ source: updated });
  } catch (error) {
    console.error("Error saving a decision:", error);
    return NextResponse.json({ error: "Failed to save the decision" }, { status: 500 });
  }
}
