import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/current-user";
import { personPlacement, personReadingChange } from "@/lib/api-utils/person-decisions";

const why = {
  reason: z.string().max(40).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
};
const decisionSchema = z.union([
  z.object({ decision: z.enum(["INCLUDE", "UNCERTAIN", "EXCLUDE"]), ...why }),
  z.object({
    status: z.enum(["INCLUDED", "EXCLUDED", "PENDING", "NEEDS_REVIEW"]),
    /** What the person read for it; worked out from the paper when left out */
    stage: z.enum(["ABSTRACT", "FULL_TEXT"]).optional(),
    ...why,
  }),
]);

/**
 * A person settles a paper. With `decision`, after reading what the tool left open: on
 * title and abstract, included and uncertain papers go on to the full text; on the full
 * text, they are in or out. With `status`, from the paper's own page: where it stands now.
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
      select: {
        id: true,
        status: true,
        hasPdf: true,
        fullTextVerdict: true,
      },
    });
    if (!source) return NextResponse.json({ error: "Paper not found" }, { status: 404 });

    const why = { reason: parsed.data.reason?.trim(), note: parsed.data.note?.trim() };
    const person = currentUser(request.headers)?.id ?? null;
    const change =
      "status" in parsed.data
        ? personPlacement(source, parsed.data.status, { ...why, stage: parsed.data.stage }, person)
        : personReadingChange(source, parsed.data.decision, why, person);
    const updated = await prisma.source.update({
      where: { id: sourceId },
      data: change,
      select: { id: true, status: true, finalDecision: true },
    });
    return NextResponse.json({ source: updated });
  } catch (error) {
    console.error("Error saving a decision:", error);
    return NextResponse.json({ error: "Failed to save the decision" }, { status: 500 });
  }
}
