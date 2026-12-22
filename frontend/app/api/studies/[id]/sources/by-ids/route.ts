import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";

const idsSchema = z.object({ ids: z.array(z.string()).min(1).max(20_000) });

/** The papers behind a number of the analysis: { ids: [...] }, by title. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = idsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Name the papers to load" }, { status: 400 });
    }
    const sources = await prisma.source.findMany({
      where: { studyId, id: { in: parsed.data.ids } },
      select: {
        id: true,
        title: true,
        authors: true,
        publicationDate: true,
        venue: true,
        doi: true,
      },
      orderBy: { title: "asc" },
    });
    return NextResponse.json({ sources });
  } catch (error) {
    console.error("Error loading the papers behind a number:", error);
    return NextResponse.json({ error: "Failed to load the papers" }, { status: 500 });
  }
}
