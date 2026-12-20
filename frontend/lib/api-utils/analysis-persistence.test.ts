import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  analysisVote: { deleteMany: vi.fn(), createMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { persistVotingData } from "./analysis-persistence";

const criteria = [
  {
    criterion: "IC1",
    votingDetails: {
      votes: [{ provider: "claude", decision: true, confidence: 0.9, reasoning: "fits" }],
    },
  },
];

describe("persistVotingData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("replaces only the votes of the full-text stage by default", async () => {
    await persistVotingData("analysis-1", criteria, []);

    expect(mockPrisma.analysisVote.deleteMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "FULL_TEXT" },
    });
    expect(mockPrisma.analysisVote.createMany.mock.calls[0][0].data[0]).toMatchObject({
      stage: "FULL_TEXT",
      provider: "claude",
      criterionType: "INCLUSION",
    });
  });

  it("replaces only the votes of the stage it is given", async () => {
    await persistVotingData("analysis-1", [], criteria, "SCREENING");

    expect(mockPrisma.analysisVote.deleteMany).toHaveBeenCalledWith({
      where: { analysisId: "analysis-1", stage: "SCREENING" },
    });
    expect(mockPrisma.analysisVote.createMany.mock.calls[0][0].data[0]).toMatchObject({
      stage: "SCREENING",
      criterionType: "EXCLUSION",
    });
  });
});
