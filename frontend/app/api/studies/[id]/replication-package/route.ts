import { NextRequest, NextResponse } from "next/server";
import { failure } from "@/lib/api-utils/failure";
import { replicationPackage } from "@/lib/services/replication/package";

/** The study's replication package as a ZIP file; with ?names=1 people keep their names. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const named = request.nextUrl.searchParams.get("names") === "1";
    const made = await replicationPackage((await params).id, { named });
    if (!made) return NextResponse.json({ error: "Study not found" }, { status: 404 });
    return new NextResponse(made.content, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${made.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return failure(error, "The package could not be made");
  }
}
