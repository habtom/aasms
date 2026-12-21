// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { POST } from "./route";

describe("POST /api/setup-check/models", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("passes on the python service's model test", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ models: [{ model: "m", ok: true }] })));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST();

    expect(response.status).toBe(200);
    expect((await response.json()).models[0].ok).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/setup-check\/models$/);
  });

  it("says so when the service cannot test", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 500 })));
    expect((await POST()).status).toBe(502);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect((await POST()).status).toBe(502);
  });
});
