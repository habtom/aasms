import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { generateStoragePath, initializeBucket, uploadFile } from "@/lib/file-store";
import type { PdfRetrievalRecord } from "@/types/source";

/** An error whose words are meant for the person. */
export class PdfError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export const pdfRecordOf = (source: { metadataExtension?: unknown }) =>
  (source.metadataExtension as { pdfRetrieval?: PdfRetrievalRecord } | null | undefined)
    ?.pdfRetrieval ?? null;

/** The paper's further metadata with what is now known of its PDF. */
export function withPdfRecord(
  metadataExtension: unknown,
  record: Omit<PdfRetrievalRecord, "attemptedAt">,
): Prisma.InputJsonObject {
  const before =
    metadataExtension && typeof metadataExtension === "object" && !Array.isArray(metadataExtension)
      ? metadataExtension
      : {};
  return {
    ...(before as Prisma.InputJsonObject),
    pdfRetrieval: { ...record, attemptedAt: new Date().toISOString() },
  };
}

/** Keeps the PDF of a paper, with where it came from. */
export async function storePdf(
  source: { id: string; studyId: string; metadataExtension?: unknown },
  content: Buffer,
  record: Omit<PdfRetrievalRecord, "attemptedAt">,
  filename = `${source.id}.pdf`,
): Promise<string> {
  await initializeBucket();
  const path = generateStoragePath(source.studyId, source.id, ".pdf");
  await uploadFile(path, content, {
    "Content-Type": "application/pdf",
    // S3 takes no other letters in the metadata of a file
    "Original-Filename": encodeURIComponent(filename),
  });
  await prisma.source.update({
    where: { id: source.id },
    data: {
      storagePath: path,
      hasPdf: true,
      needsPdf: false,
      metadataExtension: withPdfRecord(source.metadataExtension, record),
    },
  });
  return path;
}
