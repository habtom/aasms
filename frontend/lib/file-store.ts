import { createReadStream, promises as fs } from "fs";
import path from "path";
import type { Readable } from "stream";
import * as Minio from "minio";

/**
 * Where the app keeps uploaded and fetched files (PDFs, web pages, extracted text).
 *
 * FILE_STORE=folder (the default): a folder on disk, FILE_STORE_DIR, by default
 * ./data/files next to the frontend; in containers a Docker volume. Each file has a
 * small sidecar with its content type.
 *
 * FILE_STORE=s3: an S3-compatible object store such as MinIO, at MINIO_ENDPOINT and
 * MINIO_PORT with MINIO_ACCESS_KEY and MINIO_SECRET_KEY, bucket sms-documents.
 */

export const BUCKET_NAME = "sms-documents";

export interface StoredFileInfo {
  size: number;
  lastModified: Date;
  /** Lower-case keys, as S3 reports them: content-type and the like */
  metaData: Record<string, string>;
}

const s3Selected = () => process.env.FILE_STORE === "s3";

function folder(): string {
  return path.resolve(process.env.FILE_STORE_DIR || "./data/files");
}

/** The file's place in the folder; refuses paths that would leave it. */
export function folderPath(objectPath: string, root = folder()): string {
  const target = path.resolve(root, objectPath);
  if (!objectPath || path.isAbsolute(objectPath) || !target.startsWith(root + path.sep)) {
    throw new Error(`Invalid file path: ${objectPath}`);
  }
  return target;
}

const sidecar = (file: string) => `${file}.meta.json`;

let s3Client: Minio.Client | null = null;
function s3(): Minio.Client {
  s3Client ??= new Minio.Client({
    endPoint: process.env.MINIO_ENDPOINT || "localhost",
    port: parseInt(process.env.MINIO_PORT || "9000"),
    useSSL: process.env.MINIO_USE_SSL === "true",
    accessKey: process.env.MINIO_ACCESS_KEY || "minioadmin",
    secretKey: process.env.MINIO_SECRET_KEY || "minioadmin",
  });
  return s3Client;
}

/** Makes sure the store exists: the folder, or the bucket. */
export async function initializeBucket(): Promise<void> {
  if (!s3Selected()) {
    await fs.mkdir(folder(), { recursive: true });
    return;
  }
  const exists = await s3().bucketExists(BUCKET_NAME);
  if (!exists) await s3().makeBucket(BUCKET_NAME, "us-east-1");
}

export async function uploadFile(
  objectPath: string,
  buffer: Buffer,
  metadata: Record<string, string> = {},
): Promise<void> {
  if (s3Selected()) {
    await s3().putObject(BUCKET_NAME, objectPath, buffer, buffer.length, metadata);
    return;
  }
  const file = folderPath(objectPath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer);
  const lowerCase = Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [key.toLowerCase(), value]),
  );
  await fs.writeFile(sidecar(file), JSON.stringify(lowerCase));
}

export async function downloadFile(objectPath: string): Promise<Buffer> {
  if (!s3Selected()) return fs.readFile(folderPath(objectPath));
  const stream = await s3().getObject(BUCKET_NAME, objectPath);
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

/**
 * Whether a failed download means that the store does not hold the file (any more), as a
 * folder and as S3 say it. Any other error is one of the store: it may pass.
 */
export const isMissingFile = (error: unknown) =>
  ["ENOENT", "NoSuchKey", "NotFound"].includes((error as { code?: string } | null)?.code ?? "");

/** A stream of the file's bytes, for files too large to hold in memory at once. */
export async function openFileStream(objectPath: string): Promise<Readable> {
  if (s3Selected()) return s3().getObject(BUCKET_NAME, objectPath);
  return createReadStream(folderPath(objectPath));
}

/** The paths of every file under a prefix such as "studies/<id>/", sorted. */
export async function listFiles(prefix: string): Promise<string[]> {
  if (s3Selected()) {
    const names: string[] = [];
    const stream = s3().listObjectsV2(BUCKET_NAME, prefix, true);
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (item: { name?: string }) => {
        if (item.name) names.push(item.name);
      });
      stream.on("end", () => resolve());
      stream.on("error", reject);
    });
    return names.sort();
  }

  const root = folder();
  const start = folderPath(prefix, root);
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !entry.name.endsWith(".meta.json")) {
        found.push(path.relative(root, full).split(path.sep).join("/"));
      }
    }
  };
  await walk(start);
  return found.sort();
}

export async function deleteFile(objectPath: string): Promise<void> {
  if (s3Selected()) {
    await s3().removeObject(BUCKET_NAME, objectPath);
    return;
  }
  const file = folderPath(objectPath);
  await fs.rm(file, { force: true });
  await fs.rm(sidecar(file), { force: true });
}

export async function getFileMetadata(objectPath: string): Promise<StoredFileInfo> {
  if (s3Selected()) {
    const stat = await s3().statObject(BUCKET_NAME, objectPath);
    return { size: stat.size, lastModified: stat.lastModified, metaData: stat.metaData };
  }
  const file = folderPath(objectPath);
  const stat = await fs.stat(file);
  const metaData = await fs
    .readFile(sidecar(file), "utf8")
    .then((text) => JSON.parse(text) as Record<string, string>)
    .catch(() => ({}));
  return { size: stat.size, lastModified: stat.mtime, metaData };
}

/**
 * Generate storage path for a source document
 */
export function generateStoragePath(studyId: string, sourceId: string, extension: string): string {
  return `studies/${studyId}/sources/${sourceId}${extension}`;
}
