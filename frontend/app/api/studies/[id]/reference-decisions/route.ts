import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { decodeUpload, parseCsv } from "@/lib/csv";
import { isDifferenceCause } from "@/lib/differences";
import { findReferenceColumns, matchReferenceRows } from "@/lib/evaluation";

/**
 * Stores a person's own decisions on the study's papers, from a CSV with a DOI or
 * Title column and a Decision column (include, exclude or uncertain). A second upload for the same person replaces
 * the first. The tool never reads these during a screening; they only serve to
 * measure it.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const form = await request.formData();
    const file = form.get("file");
    const rater = String(form.get("rater") ?? "").trim() || "Reference";
    // A Blob rather than File: the File class differs between runtimes
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }
    if (rater.length > 100) {
      return NextResponse.json({ error: "The name is too long" }, { status: 400 });
    }

    const rows = parseCsv(decodeUpload(await (file as Blob).arrayBuffer()));
    if (rows.length < 2) {
      return NextResponse.json(
        { error: "The file has no rows below its header." },
        { status: 400 },
      );
    }
    const columns = findReferenceColumns(rows[0]);
    if ("error" in columns) {
      return NextResponse.json({ error: columns.error }, { status: 400 });
    }

    const papers = await prisma.source.findMany({
      where: { studyId },
      select: { id: true, doi: true, title: true },
    });
    const match = matchReferenceRows(rows.slice(1), columns, papers);

    await prisma.$transaction([
      prisma.referenceDecision.deleteMany({ where: { studyId, rater } }),
      prisma.referenceDecision.createMany({
        data: match.matched.map((m) => ({
          studyId,
          sourceId: m.sourceId,
          rater,
          decision: m.decision,
        })),
      }),
    ]);

    return NextResponse.json({
      rater,
      saved: match.matched.length,
      unmatchedCount: match.unmatched.length,
      unmatched: match.unmatched.slice(0, 50),
      ambiguous: match.ambiguous,
      unrecognized: match.unrecognized.slice(0, 50),
      repeated: match.repeated,
    });
  } catch (error) {
    console.error("Error storing reference decisions:", error);
    return NextResponse.json({ error: "Failed to store the decisions" }, { status: 500 });
  }
}

/**
 * Notes why a person and the tool differ on a paper: a cause (see lib/differences.ts) and
 * a sentence. The person's decision itself does not change here.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const body = await request.json().catch(() => ({}));
    const { sourceId, rater, cause, note } = body as Record<string, unknown>;
    if (typeof sourceId !== "string" || typeof rater !== "string") {
      return NextResponse.json({ error: "Say which paper and whose decision" }, { status: 400 });
    }
    if (cause !== undefined && cause !== null && !isDifferenceCause(cause)) {
      return NextResponse.json({ error: "Unknown cause" }, { status: 400 });
    }
    const { count } = await prisma.referenceDecision.updateMany({
      where: { studyId, sourceId, rater },
      data: {
        ...(cause !== undefined ? { differenceCause: cause as string | null } : {}),
        ...(typeof note === "string" ? { differenceNote: note.trim().slice(0, 2000) || null } : {}),
      },
    });
    if (count === 0) {
      return NextResponse.json({ error: "No such decision" }, { status: 404 });
    }
    return NextResponse.json({ saved: true });
  } catch (error) {
    console.error("Error noting a difference:", error);
    return NextResponse.json({ error: "Failed to save the note" }, { status: 500 });
  }
}

/** Removes one person's decisions, e.g. to upload a corrected file under another name. */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: studyId } = await params;
  const rater = request.nextUrl.searchParams.get("rater");
  if (!rater) {
    return NextResponse.json({ error: "Say whose decisions to remove" }, { status: 400 });
  }
  const { count } = await prisma.referenceDecision.deleteMany({ where: { studyId, rater } });
  return NextResponse.json({ removed: count });
}
