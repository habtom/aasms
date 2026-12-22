import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { toCsv } from "@/lib/services/export/csv";
import { schemeChanges } from "@/lib/services/classification/changes";

/** How the scheme came about, change by change; ?download=1 as a CSV file. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const download = request.nextUrl.searchParams.get("download");
    const changes = await schemeChanges((await params).id, undefined, download ? 100_000 : 200);
    if (!download) return NextResponse.json({ changes });
    const csv = toCsv(
      ["When", "Facet", "Change", "Reason", "By", "Undone"],
      [...changes]
        .reverse()
        .map((c) => [c.createdAt, c.facetName, c.summary, c.reason, c.by, c.undoneAt]),
    );
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="scheme-changes.csv"`,
      },
    });
  } catch (error) {
    return failure(error, "The changes could not be loaded");
  }
}
