// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Readable } from "stream";
import { NextRequest } from "next/server";

const mockTransfer = vi.hoisted(() => ({ exportStudy: vi.fn() }));
vi.mock("@/lib/services/study-transfer/transfer", () => mockTransfer);

import { GET } from "./route";

const params = { params: Promise.resolve({ id: "study-1" }) };
const request = (query = "") =>
  new NextRequest(`http://localhost/api/studies/study-1/export-study${query}`);

describe("GET /api/studies/[id]/export-study", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends the study as a ZIP file, with its files unless asked not to", async () => {
    mockTransfer.exportStudy.mockResolvedValue({
      stream: Readable.from([Buffer.from("PK"), Buffer.from("zip bytes")]),
      filename: "aasms-study-x-2026-12-21.zip",
      manifest: {},
    });

    const response = await GET(request(), params);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="aasms-study-x-2026-12-21.zip"',
    );
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("PKzip bytes");
    expect(mockTransfer.exportStudy).toHaveBeenCalledWith("study-1", { includeFiles: true });

    await GET(request("?files=0"), params);
    expect(mockTransfer.exportStudy).toHaveBeenLastCalledWith("study-1", { includeFiles: false });
  });

  it("answers 404 for a study that does not exist", async () => {
    mockTransfer.exportStudy.mockResolvedValue(null);
    expect((await GET(request(), params)).status).toBe(404);
  });
});
