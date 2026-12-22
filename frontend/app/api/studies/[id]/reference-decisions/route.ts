import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { decodeUpload, parseCsv } from "@/lib/csv";
import { currentUser } from "@/lib/current-user";
import { isDifferenceCause } from "@/lib/differences";
import {
  findReferenceColumns,
  matchReferenceRows,
  personPassesOn,
  readReason,
} from "@/lib/evaluation";
import {
  readingCriteria,
  ReadingError,
  saveReviewerDecision,
} from "@/lib/services/reading/reading-service";

/**
 * Stores a person's own decisions on the study's papers, from a CSV with a DOI or Title
 * column, a Decision column (include, exclude or uncertain) and, if present, a Reason and
 * a Note column. The tool never reads these during a screening; they only serve to
 * measure it. A second upload for the same person replaces the first and keeps what was
 * noted about differences from the tool, unless the decision changed sides. Decisions made
 * in the app are replaced only when asked to (`replace`).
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

    const [papers, earlier, criteria] = await Promise.all([
      prisma.source.findMany({
        where: { studyId },
        select: { id: true, doi: true, title: true },
      }),
      prisma.referenceDecision.findMany({
        where: { studyId, rater },
        select: {
          sourceId: true,
          decision: true,
          origin: true,
          differenceCause: true,
          differenceNote: true,
        },
      }),
      readingCriteria(studyId),
    ]);
    const inApp = earlier.filter((d) => d.origin === "APP").length;
    if (inApp > 0 && form.get("replace") !== "true") {
      return NextResponse.json(
        {
          error: `${rater} has already decided on ${inApp} papers in the app. The upload would replace these decisions.`,
          inApp,
        },
        { status: 409 },
      );
    }

    const match = matchReferenceRows(rows.slice(1), columns, papers);
    if (match.matched.length === 0) {
      return NextResponse.json(
        {
          error:
            match.unmatched.length > 0
              ? "None of the papers in the file is in this study. Nothing was changed."
              : "No row of the file has a decision that could be read. Nothing was changed.",
        },
        { status: 400 },
      );
    }
    const labels = criteria.map((c) => c.label);
    const before = new Map(earlier.map((d) => [d.sourceId, d]));

    await prisma.$transaction([
      prisma.referenceDecision.deleteMany({ where: { studyId, rater } }),
      prisma.referenceDecision.createMany({
        data: match.matched.map((m) => {
          const last = before.get(m.sourceId);
          const same = last && personPassesOn(last.decision) === personPassesOn(m.decision);
          return {
            studyId,
            sourceId: m.sourceId,
            rater,
            decision: m.decision,
            ...readReason(m, labels),
            ...(same && {
              differenceCause: last.differenceCause,
              differenceNote: last.differenceNote,
            }),
          };
        }),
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

const decisionSchema = z.object({
  sourceId: z.string(),
  rater: z.string().trim().min(1).max(100),
  decision: z.enum(["INCLUDE", "UNCERTAIN", "EXCLUDE"]),
  reason: z.string().max(40).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  /** Time spent on the paper; a long pause says nothing about reading */
  seconds: z.number().min(0).max(1800).nullable().optional(),
});

/** Stores one person's decision on one paper, made in the app without seeing the tool's. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = decisionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid decision" }, { status: 400 });
    }
    const saved = await saveReviewerDecision(
      studyId,
      parsed.data,
      currentUser(request.headers)?.id ?? null,
    );
    return NextResponse.json({ decision: saved });
  } catch (error) {
    if (error instanceof ReadingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error storing a decision:", error);
    return NextResponse.json({ error: "Failed to store the decision" }, { status: 500 });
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
