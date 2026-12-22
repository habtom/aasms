// @vitest-environment node
// Node's own FormData and File, as the route receives them; jsdom's differ
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findMany: vi.fn() },
  referenceDecision: { deleteMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => ops),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { DELETE, PATCH, POST } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

function upload(content: string, rater?: string) {
  const form = new FormData();
  form.append("file", new File([content], "marc.csv", { type: "text/csv" }));
  if (rater) form.append("rater", rater);
  return POST(
    new NextRequest("http://localhost:3000/api/studies/study-1/reference-decisions", {
      method: "POST",
      body: form,
    }),
    routeParams,
  );
}

describe("/api/studies/[id]/reference-decisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.source.findMany.mockResolvedValue([
      { id: "a", doi: "10.1145/abc", title: "Hybrid planning" },
      { id: "b", doi: null, title: "A survey" },
    ]);
  });

  it("stores the matched decisions under the person's name, replacing earlier ones", async () => {
    const response = await upload(
      "DOI;Title;Decision\n10.1145/abc;;kept\n;A Survey;exclude\n;Elsewhere;include\n",
      "Marc",
    );
    const body = await response.json();

    expect(body).toMatchObject({
      rater: "Marc",
      saved: 2,
      unmatchedCount: 1,
      unmatched: ["Elsewhere"],
    });
    expect(mockPrisma.referenceDecision.deleteMany).toHaveBeenCalledWith({
      where: { studyId: "study-1", rater: "Marc" },
    });
    expect(mockPrisma.referenceDecision.createMany.mock.calls[0][0].data).toEqual([
      { studyId: "study-1", sourceId: "a", rater: "Marc", decision: "INCLUDE" },
      { studyId: "study-1", sourceId: "b", rater: "Marc", decision: "EXCLUDE" },
    ]);
  });

  it("explains a file without a decision column", async () => {
    const response = await upload("Title,Notes\nA survey,fine\n");
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/no decision column/);
  });

  it("removes one person's decisions", async () => {
    mockPrisma.referenceDecision.deleteMany.mockResolvedValue({ count: 276 });
    const response = await DELETE(
      new NextRequest("http://localhost:3000/api/studies/study-1/reference-decisions?rater=Marc", {
        method: "DELETE",
      }),
      routeParams,
    );
    expect(await response.json()).toEqual({ removed: 276 });
  });

  it("notes why the person and the tool differ, and refuses unknown causes", async () => {
    const patch = (body: object) =>
      PATCH(
        new NextRequest("http://localhost:3000/api/studies/study-1/reference-decisions", {
          method: "PATCH",
          body: JSON.stringify(body),
        }),
        routeParams,
      );
    mockPrisma.referenceDecision.updateMany.mockResolvedValue({ count: 1 });
    const change = { sourceId: "a", rater: "Marc", cause: "WORDING", note: " says agent " };
    expect((await patch(change)).status).toBe(200);
    expect(mockPrisma.referenceDecision.updateMany).toHaveBeenCalledWith({
      where: { studyId: "study-1", sourceId: "a", rater: "Marc" },
      data: { differenceCause: "WORDING", differenceNote: "says agent" },
    });
    expect((await patch({ ...change, cause: "MOOD" })).status).toBe(400);
    expect((await patch({ cause: "TOOL" })).status).toBe(400);
    mockPrisma.referenceDecision.updateMany.mockResolvedValue({ count: 0 });
    expect((await patch({ sourceId: "z", rater: "Marc", cause: null })).status).toBe(404);
  });
});
