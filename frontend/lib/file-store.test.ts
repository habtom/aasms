// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, readdir } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import {
  deleteFile,
  downloadFile,
  folderPath,
  getFileMetadata,
  initializeBucket,
  listFiles,
  openFileStream,
  uploadFile,
} from "./file-store";

describe("file store in a folder", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "aasms-files-"));
    vi.stubEnv("FILE_STORE", "");
    vi.stubEnv("FILE_STORE_DIR", dir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("keeps a file with its content type and gives it back", async () => {
    await initializeBucket();
    await uploadFile("studies/s1/sources/a.pdf", Buffer.from("%PDF-1.7"), {
      "Content-Type": "application/pdf",
    });

    expect((await downloadFile("studies/s1/sources/a.pdf")).toString()).toBe("%PDF-1.7");
    const info = await getFileMetadata("studies/s1/sources/a.pdf");
    expect(info.size).toBe(8);
    expect(info.metaData["content-type"]).toBe("application/pdf");
  });

  it("deletes a file and its sidecar", async () => {
    await uploadFile("studies/s1/sources/b.txt", Buffer.from("text"));
    await deleteFile("studies/s1/sources/b.txt");
    expect(await readdir(path.join(dir, "studies/s1/sources"))).toEqual([]);
  });

  it("lists the files under a prefix, without their sidecars", async () => {
    await uploadFile("studies/s1/sources/a.pdf", Buffer.from("a"));
    await uploadFile("studies/s1/sources/sub/b.txt", Buffer.from("b"));
    await uploadFile("studies/s2/sources/c.pdf", Buffer.from("c"));

    expect(await listFiles("studies/s1/")).toEqual([
      "studies/s1/sources/a.pdf",
      "studies/s1/sources/sub/b.txt",
    ]);
    expect(await listFiles("studies/none/")).toEqual([]);
  });

  it("streams a file", async () => {
    await uploadFile("studies/s1/sources/a.pdf", Buffer.from("%PDF-1.7 long"));
    const chunks: Buffer[] = [];
    for await (const chunk of await openFileStream("studies/s1/sources/a.pdf")) {
      chunks.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).toString()).toBe("%PDF-1.7 long");
  });

  it("refuses paths that would leave the folder", () => {
    expect(() => folderPath("../outside.pdf", dir)).toThrow(/Invalid file path/);
    expect(() => folderPath("/etc/passwd", dir)).toThrow(/Invalid file path/);
    expect(() => folderPath("", dir)).toThrow(/Invalid file path/);
    expect(folderPath("studies/x/sources/y.pdf", dir)).toBe(
      path.join(dir, "studies/x/sources/y.pdf"),
    );
  });
});
