// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockTransfer = vi.hoisted(() => ({ importStudy: vi.fn() }));
vi.mock("@/lib/services/study-transfer/transfer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/study-transfer/transfer")>()),
  ...mockTransfer,
}));

import { TransferError } from "@/lib/services/study-transfer/transfer";
import { POST } from "./route";

function request(fields: Record<string, string | Blob>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return new NextRequest("http://localhost/api/studies/import-study", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/studies/import-study", () => {
  beforeEach(() => vi.clearAllMocks());

  it("imports the uploaded export, as it is or as a copy", async () => {
    mockTransfer.importStudy.mockResolvedValue({ studyId: "s-new", title: "T", files: 0 });
    const file = new Blob([new Uint8Array([80, 75, 3, 4])], { type: "application/zip" });

    const response = await POST(request({ file, asCopy: "true" }));

    expect(response.status).toBe(201);
    expect((await response.json()).studyId).toBe("s-new");
    const [buffer, options] = mockTransfer.importStudy.mock.calls[0];
    expect([...buffer]).toEqual([80, 75, 3, 4]);
    expect(options).toEqual({ asCopy: true });

    await POST(request({ file }));
    expect(mockTransfer.importStudy.mock.calls[1][1]).toEqual({ asCopy: false });
  });

  it("asks for a file", async () => {
    const response = await POST(request({ asCopy: "true" }));
    expect(response.status).toBe(400);
    expect(mockTransfer.importStudy).not.toHaveBeenCalled();
  });

  it("passes on why an export cannot be imported", async () => {
    mockTransfer.importStudy.mockRejectedValueOnce(
      new TransferError("This installation has this study already", 409),
    );
    const response = await POST(request({ file: new Blob(["x"]) }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/has this study already/);

    mockTransfer.importStudy.mockRejectedValueOnce(new Error("disk full"));
    expect((await POST(request({ file: new Blob(["x"]) }))).status).toBe(500);
  });
});
