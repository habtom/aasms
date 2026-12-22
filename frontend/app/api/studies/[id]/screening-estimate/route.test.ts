// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockEstimate = vi.hoisted(() => ({ estimateScreening: vi.fn() }));
vi.mock("@/lib/services/screening/estimate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/screening/estimate")>()),
  ...mockEstimate,
}));

const mockCriteria = vi.hoisted(() => ({ criteriaOf: vi.fn() }));
vi.mock("@/lib/services/screening/criteria", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/screening/criteria")>()),
  ...mockCriteria,
}));

import { NO_CRITERIA, ScreeningError } from "@/lib/services/screening/criteria";
import { POST } from "./route";

const asks = { researchQuestions: [], inclusionCriteria: ["It plans"], exclusionCriteria: [] };

const params = { params: Promise.resolve({ id: "study-1" }) };

function request(body: unknown) {
  return new NextRequest("http://localhost/api/studies/study-1/screening-estimate", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/studies/[id]/screening-estimate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCriteria.criteriaOf.mockResolvedValue(asks);
  });

  it("refuses a study without criteria, with the way out", async () => {
    mockCriteria.criteriaOf.mockRejectedValue(new ScreeningError(NO_CRITERIA, 409));
    const refused = await POST(request({ stage: "SCREENING", sourceIds: ["a"] }), params);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("under Parameters");
    expect(mockEstimate.estimateScreening).not.toHaveBeenCalled();
  });

  it("estimates the title and abstract screening of the given papers", async () => {
    mockEstimate.estimateScreening.mockResolvedValue({ papers: 2 });

    const response = await POST(request({ stage: "SCREENING", sourceIds: ["a", "b"] }), params);

    expect(response.status).toBe(200);
    // With the criteria, so that they are seen before the screening starts
    expect(await response.json()).toEqual({ papers: 2, asks });
    expect(mockEstimate.estimateScreening).toHaveBeenCalledWith("study-1", "SCREENING", ["a", "b"]);
  });

  it("estimates the full text of every pending paper without ids", async () => {
    mockEstimate.estimateScreening.mockResolvedValue({ papers: 7 });

    const response = await POST(request({ stage: "FULL_TEXT" }), params);

    expect(response.status).toBe(200);
    expect(mockEstimate.estimateScreening).toHaveBeenCalledWith("study-1", "FULL_TEXT", undefined);
  });

  it("refuses an unknown stage, bad ids and a screening without papers", async () => {
    for (const body of [
      "not json",
      { stage: "OTHER" },
      { stage: "SCREENING", sourceIds: "a" },
      { stage: "SCREENING", sourceIds: [1] },
      { stage: "SCREENING", sourceIds: [] },
    ]) {
      const response = await POST(request(body), params);
      expect(response.status).toBe(400);
    }
    expect(mockEstimate.estimateScreening).not.toHaveBeenCalled();
  });

  it("passes on why there is no estimate", async () => {
    mockEstimate.estimateScreening.mockRejectedValueOnce(
      new ScreeningError("The python service did not answer", 502),
    );
    const failed = await POST(request({ stage: "FULL_TEXT" }), params);
    expect(failed.status).toBe(502);
    expect((await failed.json()).error).toBe("The python service did not answer");

    mockEstimate.estimateScreening.mockRejectedValueOnce(new Error("boom"));
    expect((await POST(request({ stage: "FULL_TEXT" }), params)).status).toBe(500);
  });
});
