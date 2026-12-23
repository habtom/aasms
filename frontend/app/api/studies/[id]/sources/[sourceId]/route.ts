import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { needsReading, problemInWords } from "@/lib/services/texts/read";
import { parsePublicationDate } from "@/lib/publication-year";
import { personStatusChange } from "@/lib/api-utils/person-decisions";
import { currentUser, personLabel } from "@/lib/current-user";
import { z } from "zod";

const updateSourceSchema = z.object({
  title: z.string().min(1).optional(),
  authors: z.array(z.string()).optional(),
  publicationDate: z.string().optional(),
  year: z.string().optional(),
  venue: z.string().optional(),
  doi: z.string().optional(),
  abstract: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  sourceCategory: z.enum(["FORMAL", "GREY"]).optional(),
  bibtex: z.string().optional(),
  needsPdf: z.boolean().optional(),
  allowMetadataOnlyClassification: z.boolean().optional(),
  status: z
    .enum([
      "PENDING",
      "ANALYZING",
      "ANALYZED",
      "INCLUDED",
      "EXCLUDED",
      "NEEDS_REVIEW",
      "PENDING_METADATA",
      "EXTRACTING_METADATA",
      "READY_FOR_ANALYSIS",
      "ANALYZING_INCLUSION",
      "ANALYZING_CLASSIFICATION",
      "CLASSIFIED",
    ])
    .optional(),
  metadataExtension: z.any().optional(),
  metadataParsed: z.any().optional(),
  metadataChosen: z.any().optional(),
  metadataChosenSource: z.string().optional(),
});

// GET /api/studies/[id]/sources/[sourceId] - Get source details
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;

    const source = await prisma.source.findFirst({
      where: {
        id: sourceId,
        studyId,
      },
      include: {
        study: {
          include: {
            parameters: true,
          },
        },
        analysis: {
          include: {
            classifications: true,
          },
        },
        personDecisions: { orderBy: { createdAt: "desc" }, take: 10 },
        auditDraw: { select: { kind: true, createdAt: true } },
        text: {
          select: { path: true, readAt: true, pages: true, problem: true, incomplete: true },
        },
      },
    });

    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }
    // What the search keeps of the stored file; of a file that came later it knows nothing yet
    const kept = source.text && !needsReading(source) ? source.text : null;

    // Names of the people behind the decisions, as the team list knows them
    return NextResponse.json({
      data: {
        ...source,
        text: kept && {
          pages: kept.pages,
          problem: kept.problem && problemInWords(kept.problem),
          incomplete: kept.incomplete,
        },
        personDecisions: source.personDecisions.map((d) => ({
          ...d,
          decidedByName: personLabel(d.decidedBy),
        })),
        auditDecidedByName: personLabel(source.auditDecidedBy),
      },
    });
  } catch (error) {
    console.error("Error fetching source:", error);
    return NextResponse.json({ error: "Failed to fetch source" }, { status: 500 });
  }
}

// PATCH /api/studies/[id]/sources/[sourceId] - Update source metadata
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;
    const body = await request.json();

    const validation = updateSourceSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validation.error.errors },
        { status: 400 },
      );
    }

    // Verify source belongs to study
    const existingSource = await prisma.source.findFirst({
      where: {
        id: sourceId,
        studyId,
      },
    });

    if (!existingSource) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    // Parse publication date if provided
    let publicationDate: Date | null | undefined = undefined;
    if (validation.data.publicationDate !== undefined) {
      publicationDate = parsePublicationDate(validation.data.publicationDate);
    }

    const dataToUpdate: any = {
      ...validation.data,
      publicationDate,
    };

    // Handle manual year update: Convert to Date(UTC year, 11, 31) sentinel
    if (validation.data.year) {
      try {
        const yearNum = parseInt(validation.data.year);
        if (!isNaN(yearNum)) {
          // Create Dec 31st date in UTC
          const sentinelDate = new Date(Date.UTC(yearNum, 11, 31));
          dataToUpdate.publicationDate = sentinelDate;
        }
      } catch (e) {
        // Ignore invalid year
      }
    }
    // Source has no `year` column. The metadata editor always sends `year`, as "" for
    // sources with a full date or no date; Prisma rejects the unknown field and the
    // whole update fails, so drop it in every case.
    delete dataToUpdate.year;

    // Settled metadata make a paper that waited for them ready to screen; on any other
    // paper they correct its record and decide nothing
    const awaited = ["PENDING_METADATA", "EXTRACTING_METADATA"].includes(existingSource.status);
    if (
      awaited &&
      validation.data.metadataChosen !== undefined &&
      validation.data.status === undefined
    ) {
      dataToUpdate.status = "READY_FOR_ANALYSIS";
    }

    // A status set here is a person's decision: log it and settle the final decision
    if (validation.data.status !== undefined) {
      const change = personStatusChange(
        existingSource,
        validation.data.status,
        currentUser(request.headers)?.id ?? null,
      );
      if (change) Object.assign(dataToUpdate, change);
    }

    const updatedSource = await prisma.source.update({
      where: { id: sourceId },
      data: dataToUpdate,
      include: {
        analysis: {
          include: {
            classifications: true,
          },
        },
      },
    });

    return NextResponse.json({ data: updatedSource });
  } catch (error) {
    console.error("Error updating source:", error);
    return NextResponse.json({ error: "Failed to update source" }, { status: 500 });
  }
}

// DELETE /api/studies/[id]/sources/[sourceId] - Delete source
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; sourceId: string }> },
) {
  try {
    const { id: studyId, sourceId } = await params;

    // Verify source belongs to study
    const existingSource = await prisma.source.findFirst({
      where: {
        id: sourceId,
        studyId,
      },
    });

    if (!existingSource) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    // Delete source (cascade will handle analysis and classifications)
    await prisma.source.delete({
      where: { id: sourceId },
    });

    // TODO: Also delete file from MinIO if it has a storagePath

    return NextResponse.json({ message: "Source deleted successfully" });
  } catch (error) {
    console.error("Error deleting source:", error);
    return NextResponse.json({ error: "Failed to delete source" }, { status: 500 });
  }
}
