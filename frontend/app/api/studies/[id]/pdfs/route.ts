import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { missingAsCsv, pdfOverview } from "@/lib/services/pdfs/overview";

/** Which papers miss their PDF, and where to get it; with ?download=1 as a CSV file. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const overview = await pdfOverview(studyId);
    if (!overview) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    if (!request.nextUrl.searchParams.get("download")) return NextResponse.json(overview);
    return new NextResponse(missingAsCsv(overview.missing), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="missing-pdfs.csv"',
      },
    });
  } catch (error) {
    return failure(error, "The list of PDFs could not be loaded");
  }
}
