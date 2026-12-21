import { NextRequest, NextResponse } from "next/server";
import { TransferError, importStudy } from "@/lib/services/study-transfer/transfer";

export const dynamic = "force-dynamic";

/**
 * Imports a study export (multipart: "file", and "asCopy" = "true" to give every
 * record a new id). Answers with the new study's id and what was imported.
 */
export async function POST(request: NextRequest) {
  try {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "Choose a study export (.zip) to import" }, { status: 400 });
    }
    const asCopy = form?.get("asCopy") === "true";
    const buffer = Buffer.from(await (file as Blob).arrayBuffer());

    const result = await importStudy(buffer, { asCopy });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof TransferError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error importing a study:", error);
    return NextResponse.json({ error: "Failed to import the study" }, { status: 500 });
  }
}
