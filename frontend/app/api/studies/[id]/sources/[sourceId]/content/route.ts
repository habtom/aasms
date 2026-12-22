import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { downloadFile, getFileMetadata } from "@/lib/file-store";

/**
 * The header that names a file shown in the browser. Headers take plain ASCII only, and
 * titles have dashes and quotes that are not: they go into the encoded form.
 */
function inlineAs(title: string, ending: string): string {
  const plain = title
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]+/g, " ")
    .replace(/["\\/:*?<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const full = encodeURIComponent(title.slice(0, 200) + ending).replace(/['()*]/g, escape);
  return `inline; filename="${plain || "paper"}${ending}"; filename*=UTF-8''${full}`;
}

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
    });

    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    if (!source.storagePath) {
      return NextResponse.json({ error: "Source has no stored file" }, { status: 404 });
    }

    try {
      // Get file content
      const buffer = await downloadFile(source.storagePath);

      // Try to get metadata for content type, otherwise default to PDF
      let contentType = "application/pdf";
      try {
        const metadata = await getFileMetadata(source.storagePath);
        if (metadata.metaData && metadata.metaData["content-type"]) {
          contentType = metadata.metaData["content-type"];
        }
      } catch (e) {
        // Ignore metadata error, use default
      }

      const pdf = contentType.includes("pdf");
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": inlineAs(source.title || "source", pdf ? ".pdf" : ""),
          // A stored web page is shown as it looked, but nothing in it runs in this app
          ...(pdf
            ? {}
            : { "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" }),
        },
      });
    } catch (error) {
      console.error("Error downloading file:", error);
      return NextResponse.json({ error: "Failed to retrieve file" }, { status: 500 });
    }
  } catch (error) {
    console.error("Error serving source content:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
