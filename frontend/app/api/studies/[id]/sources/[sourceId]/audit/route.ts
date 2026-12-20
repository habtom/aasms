import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { personStatusChange } from "@/lib/api-utils/person-decisions";
import { currentUser } from "@/lib/current-user";

const verdictSchema = z.object({
  // EXCLUDE: the exclusion was right. INCLUDE: the paper should have been kept.
  decision: z.enum(["EXCLUDE", "INCLUDE"]),
  note: z.string().max(2000).optional(),
});

/**
 * A person's verdict on a paper drawn for the check of the screening's exclusions.
 * Keeping it moves the paper back to Pending, where kept papers wait for the
 * full-text step; the status change is logged like any other a person makes.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  const { id: studyId, sourceId } = await params;
  const parsed = verdictSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const source = await prisma.source.findFirst({
      where: { id: sourceId, studyId },
      select: { id: true, status: true, finalDecision: true, hasPdf: true, auditDrawId: true },
    });
    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }
    if (!source.auditDrawId) {
      return NextResponse.json(
        { error: "This paper was not drawn for the check of the screening's exclusions." },
        { status: 400 },
      );
    }

    const { decision, note } = parsed.data;
    const kept = decision === "INCLUDE";
    const decidedBy = currentUser(request.headers)?.id ?? null;
    const change = personStatusChange(source, kept ? "PENDING" : "EXCLUDED", decidedBy);

    const updated = await prisma.source.update({
      where: { id: sourceId },
      data: {
        auditDecision: decision,
        auditDecidedAt: new Date(),
        auditDecidedBy: decidedBy,
        auditNote: note?.trim() || null,
        ...(change && { ...change, needsPdf: kept && !source.hasPdf }),
      },
      select: {
        id: true,
        status: true,
        auditDecision: true,
        auditDecidedAt: true,
        auditNote: true,
      },
    });
    return NextResponse.json(updated);
  } catch (error) {
    console.error("Error saving the verdict of the exclusion check:", error);
    return NextResponse.json({ error: "Failed to save the verdict" }, { status: 500 });
  }
}
