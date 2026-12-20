import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { resetFrontendVersion } from "@/lib/app-version";

import { GET } from "./route";

describe("GET /api/version", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetFrontendVersion();
  });

  it("reports both versions and warns when they differ", async () => {
    vi.stubEnv("APP_COMMIT", "abc1234");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            version: { commit: "def5678", committed_at: null, local_changes: false },
            mode: "per_criterion",
            voting: true,
            models: [],
            prompt_fingerprint: "0123456789ab",
            test_mode: false,
          }),
        ),
      ),
    );

    const body = await (await GET(new NextRequest("http://localhost:3000/api/version"))).json();

    expect(body.frontend.commit).toBe("abc1234");
    expect(body.service.commit).toBe("def5678");
    expect(body.screening.prompt_fingerprint).toBe("0123456789ab");
    expect(body.warnings[0]).toMatch(/different versions/);
    // Nobody is signed in without the gate
    expect(body.user).toBeNull();
  });
});
