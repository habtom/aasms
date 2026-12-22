import { downloadFile } from "@/lib/file-store";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";

/**
 * Get the best available metadata for a source, falling back through
 * chosen -> parsed -> extension -> source fields.
 */
export function getChosenMetadata(source: {
  metadataChosen?: any;
  metadataParsed?: any;
  metadataExtension?: any;
}): Record<string, any> {
  return source.metadataChosen || source.metadataParsed || source.metadataExtension || {};
}

/**
 * Build the source content payload for Python service from a source and its chosen metadata.
 */
export function buildSourceContent(
  source: {
    title: string | null;
    authors: string[];
    abstract: string | null;
    venue: string | null;
    doi: string | null;
    keywords?: string[];
    publicationDate?: Date | null;
  },
  chosen: Record<string, any>,
  options?: { includePublicationDate?: boolean },
): Record<string, any> {
  const content: Record<string, any> = {
    title: chosen.title || source.title || "",
    authors: chosen.authors || source.authors || [],
    abstract: chosen.abstract || source.abstract || "",
    venue: chosen.venue || source.venue || "",
    doi: chosen.doi || source.doi || "",
    keywords: chosen.keywords || source.keywords || [],
    content_excerpt: chosen.content_excerpt || "",
  };

  if (options?.includePublicationDate) {
    content.publication_date =
      source.publicationDate?.toISOString() || chosen.publicationDate || "";
  }

  return content;
}

/**
 * Download a source's PDF from MinIO if available.
 * Returns null if no PDF, or if download fails and throwOnError is false.
 */
export async function downloadSourcePdf(
  source: { hasPdf: boolean; storagePath: string | null },
  options?: { throwOnError?: boolean; logPrefix?: string },
): Promise<Buffer | null> {
  if (!source.hasPdf) return null;

  const prefix = options?.logPrefix || "[pdf]";

  if (!source.storagePath) {
    if (options?.throwOnError) {
      throw new Error("Source is marked as PDF but has no storage path");
    }
    console.warn(`${prefix} Source marked as PDF but storagePath missing`);
    return null;
  }

  try {
    const buffer = await downloadFile(source.storagePath);
    console.log(`${prefix} PDF downloaded`, {
      storagePath: source.storagePath,
      size: buffer.length,
    });
    return buffer;
  } catch (error) {
    if (options?.throwOnError) {
      throw new Error("Failed to download PDF file");
    }
    console.error(`${prefix} PDF download failed`, {
      storagePath: source.storagePath,
      error,
    });
    return null;
  }
}

// As much of a text as the python service reads of a PDF
const MAX_TEXT_CHARS = 100_000;

/**
 * What there is to read of a paper beyond its record: its PDF, whose text the python
 * service extracts, or the text of a stored web page, which goes into the content.
 */
export async function addStoredText(
  content: Record<string, any>,
  source: { hasPdf: boolean; storagePath: string | null },
  logPrefix: string,
): Promise<Buffer | null> {
  const path = source.storagePath;
  if (source.hasPdf || !path || !/\.(html|txt)$/i.test(path)) {
    return downloadSourcePdf(source, { throwOnError: true, logPrefix });
  }
  // A page is stored twice, as it looked and as plain text
  const text = await downloadFile(path.replace(/\.html$/i, ".txt")).catch(() => null);
  if (text) content.content_excerpt = text.toString("utf8").slice(0, MAX_TEXT_CHARS);
  return null;
}

/** The python service gave no usable answer; the message says why. */
export class PythonServiceError extends Error {
  constructor(
    message: string,
    /**
     * Set when it is not about the paper: a provider, or the service itself, does not
     * answer. "lasting" does not pass by itself (no credit, a used-up quota, a wrong key).
     */
    readonly trouble: "lasting" | "passing" | null = null,
    /** What the calls before the error have used: they are billed all the same */
    readonly usage: unknown = null,
  ) {
    super(message);
  }
}

/**
 * Asks the python service about a paper, with its PDF where there is one. The service
 * answers at once and keeps the connection alive while the models work, so an error may
 * also come as part of the reply.
 */
export async function askPythonService<T>(
  endpoint: string,
  payload: Record<string, any>,
  pdfBuffer: Buffer | null,
): Promise<T> {
  let response: Response;
  try {
    response = await callPythonService(endpoint, payload, pdfBuffer);
  } catch (error) {
    throw new PythonServiceError(
      `The python service did not answer: ${error instanceof Error ? error.message : error}`,
      "passing",
    );
  }
  const body = await response.json().catch(() => null);
  const said = body?.error ?? body?.detail;
  if (!response.ok || !body || typeof body.error === "string") {
    throw new PythonServiceError(
      typeof said === "string" ? said : `The python service answered ${response.status}`,
      body?.trouble ?? (body ? null : "passing"),
      body?.usage,
    );
  }
  return body as T;
}

/**
 * Call the Python service with either a file upload or JSON text payload.
 * Handles the FormData/JSON branching pattern shared across all analyze/classify routes.
 */
export async function callPythonService(
  endpoint: string,
  payload: Record<string, any>,
  pdfBuffer: Buffer | null,
): Promise<Response> {
  if (pdfBuffer && pdfBuffer.length > 0) {
    const formData = new FormData();
    formData.append("payload", JSON.stringify(payload));
    const pdfBlob = new Blob([new Uint8Array(pdfBuffer)], { type: "application/pdf" });
    formData.append("file", pdfBlob, "source.pdf");

    return fetch(`${PYTHON_SERVICE_URL}${endpoint}`, {
      method: "POST",
      body: formData as any,
    });
  }

  return fetch(`${PYTHON_SERVICE_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
