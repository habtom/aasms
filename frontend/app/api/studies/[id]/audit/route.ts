import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuditDrawError,
  createAuditDraw,
  getAuditOverview,
} from "@/lib/services/audit/audit-service";

const drawSchema = z.object({
  importBatchId: z.string().nullable(),
  kind: z.enum(["SAMPLE", "FULL"]),
  fraction: z.number().gt(0).lte(1).optional(),
  seed: z.number().int().min(1).max(2147483647).optional(),
});

/** The check of the screening's exclusions: its state for each import. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    return NextResponse.json({ batches: await getAuditOverview(studyId) });
  } catch (error) {
    console.error("Error loading the exclusion check:", error);
    return NextResponse.json({ error: "Failed to load the exclusion check" }, { status: 500 });
  }
}

/** Draws papers of one import for the check (a random sample, or all of them after a hit). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: studyId } = await params;
  const parsed = drawSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const draw = await createAuditDraw(studyId, parsed.data);
    return NextResponse.json({ draw }, { status: 201 });
  } catch (error) {
    if (error instanceof AuditDrawError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error drawing papers for the exclusion check:", error);
    return NextResponse.json({ error: "Failed to draw papers" }, { status: 500 });
  }
}
