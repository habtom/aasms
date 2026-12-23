import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { prisma } from "@/lib/db";
import { askForPage, forTheForm } from "@/lib/services/pages/read";
import { readPageSchema } from "@/lib/validations";

/**
 * Reads the web page at an address for the form that adds a source: what the page says of
 * itself, and how much text it has. Nothing is stored; the text is read again, from what
 * the python service remembers, when the source is added.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const asked = readPageSchema.safeParse(await request.json().catch(() => null));
    if (!asked.success) {
      return NextResponse.json({ error: "An address is needed" }, { status: 400 });
    }
    const study = await prisma.study.findUnique({ where: { id: studyId }, select: { id: true } });
    if (!study) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json({ data: forTheForm(await askForPage(asked.data.url)) });
  } catch (error) {
    return failure(error, "The page could not be read");
  }
}
