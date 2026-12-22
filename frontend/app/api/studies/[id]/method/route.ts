import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/current-user";
import { methodChecklist, saveMethodNote } from "@/lib/services/method/checklist";

/** The method checklist of the study, with its scores and the threats to validity. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const data = await methodChecklist((await params).id);
    if (!data) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return NextResponse.json(data);
  } catch (error) {
    console.error("Error loading the method checklist:", error);
    return NextResponse.json({ error: "Failed to load the checklist" }, { status: 500 });
  }
}

const noteSchema = z.object({
  key: z.string(),
  /** Whether the action was taken; null leaves it to the study's data */
  done: z.boolean().nullable().optional(),
  note: z.string().max(10_000).nullable().optional(),
});

/** What a person says about one action or one kind of validity. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = noteSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const { key, ...input } = parsed.data;
    const saved = await saveMethodNote(
      studyId,
      key,
      input,
      currentUser(request.headers)?.id ?? null,
    );
    if (!saved) return NextResponse.json({ error: `Unknown action: ${key}` }, { status: 400 });
    return NextResponse.json({ saved: key });
  } catch (error) {
    console.error("Error saving a note on the method:", error);
    return NextResponse.json({ error: "The note was not saved" }, { status: 500 });
  }
}
