import { NextRequest, NextResponse } from "next/server";
import { exportStudy } from "@/lib/services/study-transfer/transfer";

// Can take a while for a large study with its PDFs
export const dynamic = "force-dynamic";

/** Streams a Node stream to the browser, reading on only as fast as it is sent. */
function webStream(node: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      node.on("data", (chunk: Buffer) => {
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
        if ((controller.desiredSize ?? 1) <= 0) node.pause();
      });
      node.on("end", () => controller.close());
      node.on("error", (error) => controller.error(error));
    },
    pull() {
      node.resume();
    },
    cancel() {
      node.pause();
    },
  });
}

/**
 * The whole study as one ZIP file (see lib/services/study-transfer/transfer.ts), to
 * import into another installation. ?files=0 leaves out the PDFs and other files.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const includeFiles = request.nextUrl.searchParams.get("files") !== "0";
    const result = await exportStudy(studyId, { includeFiles });
    if (!result) {
      return NextResponse.json({ error: "Study not found" }, { status: 404 });
    }
    return new NextResponse(webStream(result.stream), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Error exporting the study:", error);
    return NextResponse.json({ error: "Failed to export the study" }, { status: 500 });
  }
}
