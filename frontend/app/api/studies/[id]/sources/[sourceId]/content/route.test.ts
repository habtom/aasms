// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  downloadFile: vi.fn(),
  getFileMetadata: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { source: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/file-store", () => ({
  downloadFile: mocks.downloadFile,
  getFileMetadata: mocks.getFileMetadata,
}));

import { GET } from "./route";

const open = () =>
  GET(new NextRequest("http://localhost:3000/x"), {
    params: Promise.resolve({ id: "study", sourceId: "paper" }),
  });

describe("GET .../content", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.downloadFile.mockResolvedValue(Buffer.from("%PDF-1.4"));
    mocks.getFileMetadata.mockResolvedValue({ metaData: { "content-type": "application/pdf" } });
  });

  it("opens a PDF whose title has dashes, quotes and letters of other scripts", async () => {
    mocks.findFirst.mockResolvedValue({
      title: 'Planning – "Neuro-Symbolic" Agents’ Größe 計画',
      storagePath: "study/paper.pdf",
    });
    const response = await open();
    expect(response.status).toBe(200);
    const name = response.headers.get("Content-Disposition")!;
    expect(name).toMatch(/^inline; filename="Planning Neuro-Symbolic Agents Gro e\.pdf"; /);
    expect(decodeURIComponent(name.split("UTF-8''")[1])).toBe(
      'Planning – "Neuro-Symbolic" Agents’ Größe 計画.pdf',
    );
  });

  it("shows a stored web page without letting it run anything", async () => {
    mocks.findFirst.mockResolvedValue({ title: "A page", storagePath: "study/page.html" });
    mocks.getFileMetadata.mockResolvedValue({ metaData: { "content-type": "text/html" } });
    const response = await open();
    expect(response.headers.get("Content-Security-Policy")).toBe("sandbox");
    expect(response.headers.get("Content-Type")).toBe("text/html");
  });

  it("says so when nothing is stored", async () => {
    mocks.findFirst.mockResolvedValue({ title: "A paper", storagePath: null });
    expect((await open()).status).toBe(404);
  });
});
