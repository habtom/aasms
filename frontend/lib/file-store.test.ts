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

  it("refuses paths that would leave the folder", () => {
    expect(() => folderPath("../outside.pdf", dir)).toThrow(/Invalid file path/);
    expect(() => folderPath("/etc/passwd", dir)).toThrow(/Invalid file path/);
    expect(() => folderPath("", dir)).toThrow(/Invalid file path/);
    expect(folderPath("studies/x/sources/y.pdf", dir)).toBe(
      path.join(dir, "studies/x/sources/y.pdf"),
    );
  });
});
