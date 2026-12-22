// @vitest-environment node
// Node's own FormData and File, as the route receives them; jsdom's differ
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockPrisma = vi.hoisted(() => ({
  source: { findMany: vi.fn() },
  referenceDecision: {
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    updateMany: vi.fn(),
  },
  studyParameters: { findUnique: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => ops),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { DELETE, PATCH, POST } from "./route";

const routeParams = { params: Promise.resolve({ id: "study-1" }) };

function upload(content: string, rater?: string, replace?: boolean) {
  const form = new FormData();
  form.append("file", new File([content], "marc.csv", { type: "text/csv" }));
  if (rater) form.append("rater", rater);
  if (replace) form.append("replace", "true");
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
    mockPrisma.referenceDecision.findMany.mockResolvedValue([]);
    mockPrisma.studyParameters.findUnique.mockResolvedValue({
      inclusionCriteria: [{ criterion: "Plans" }],
      exclusionCriteria: [{ criterion: "EC3: A survey" }],
    });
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
      {
        studyId: "study-1",
        sourceId: "a",
        rater: "Marc",
        decision: "INCLUDE",
        reason: null,
        note: null,
      },
      {
        studyId: "study-1",
        sourceId: "b",
        rater: "Marc",
        decision: "EXCLUDE",
        reason: null,
        note: null,
      },
    ]);
  });

  it("reads reasons and notes, and keeps what was noted about differences", async () => {
    mockPrisma.referenceDecision.findMany.mockResolvedValue([
      {
        sourceId: "a",
        decision: "EXCLUDE",
        origin: "UPLOAD",
        differenceCause: "TOOL",
        differenceNote: "missed the planner",
      },
      {
        sourceId: "b",
        decision: "EXCLUDE",
        origin: "UPLOAD",
        differenceCause: "WORDING",
        differenceNote: "surveys",
      },
    ]);
    await upload(
      "Title,Decision,Reason (Marc's label),Comment\n" +
        "Hybrid planning,include,,read twice\nA survey,exclude,EC3 only a survey,\n",
      "Marc",
    );
    const [a, b] = mockPrisma.referenceDecision.createMany.mock.calls[0][0].data;
    // The decision on this paper changed sides: the old difference no longer stands
    expect(a).toEqual({
      studyId: "study-1",
      sourceId: "a",
      rater: "Marc",
      decision: "INCLUDE",
      reason: null,
      note: "read twice",
    });
    expect(b).toMatchObject({
      reason: "EC3",
      note: "EC3 only a survey",
      differenceCause: "WORDING",
      differenceNote: "surveys",
    });
  });

  it("does not replace decisions made in the app unless asked to", async () => {
    mockPrisma.referenceDecision.findMany.mockResolvedValue([
      { sourceId: "a", decision: "INCLUDE", origin: "APP" },
    ]);
    const refused = await upload("Title,Decision\nA survey,exclude\n", "Marc");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ inApp: 1 });
    expect(mockPrisma.referenceDecision.deleteMany).not.toHaveBeenCalled();
    expect((await upload("Title,Decision\nA survey,exclude\n", "Marc", true)).status).toBe(200);
  });

  it("changes nothing when the file fits no paper of the study", async () => {
    const response = await upload("Title,Decision\nElsewhere,include\n", "Marc");
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/Nothing was changed/);
    expect(mockPrisma.referenceDecision.deleteMany).not.toHaveBeenCalled();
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
