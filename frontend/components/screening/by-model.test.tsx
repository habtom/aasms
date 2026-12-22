import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { compareModels } from "@/lib/model-comparison";
import { evaluateScreening } from "@/lib/evaluation";
import type { FailedVotes } from "@/lib/votes";
import { ModelTable } from "./screening-evaluation";
import { ScreeningRuns, type RunRecord } from "./screening-runs";

const text = (element: React.ReactElement) =>
  renderToStaticMarkup(element)
    .replace(/<\/?(td|th|tr|p|ul|li|div|h\d)\b[^>]*>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");

describe("what the page says about each model", () => {
  it("puts each model alone next to the vote of all", () => {
    const votes = (...decisions: boolean[]) =>
      decisions.map((decision, i) => ({ provider: `p${i}`, model: `model-${i}`, decision }));
    const paper = (met: boolean, ...decisions: boolean[]) => ({
      human: "INCLUDE" as const,
      result: { inclusion: [{ met, votes: votes(...decisions) }], exclusion: [] },
    });
    const models = compareModels([
      paper(true, true, true, false),
      paper(false, false, true, false),
    ]);
    const vote = evaluateScreening([
      { human: "INCLUDE", tool: "INCLUDE" },
      { human: "INCLUDE", tool: "EXCLUDE" },
    ]);

    const shown = text(<ModelTable vote={vote} models={models} />);
    expect(shown).toContain("The vote of all 1 of 2 n/a");
    expect(shown).toContain("model-0 alone 1 of 2 n/a 0.00 0 of 2 0 of 2 0 of 2");
    expect(shown).toContain("model-1 alone 2 of 2 n/a n/a 1 of 2 0 of 2 0 of 2");
    expect(shown).toContain("model-2 alone 0 of 2 n/a 0.00 1 of 2");
    // One model that screened alone needs no comparison with itself
    expect(text(<ModelTable vote={vote} models={[]} />)).toBe("");
  });

  it("names the votes a run lost, and what the provider said", () => {
    const failedVotes: FailedVotes[] = [
      {
        provider: "claude",
        model: "claude-haiku",
        failed: 3,
        votes: 90,
        papers: 1,
        reasons: [
          { reason: "the model declined to answer", count: 2 },
          { reason: "429 too many requests", count: 1 },
        ],
      },
    ];
    const run = {
      id: "r",
      stage: "SCREENING",
      trigger: "import",
      status: "FINISHED",
      startedAt: "2027-01-05T10:00:00Z",
      finishedAt: "2027-01-05T10:05:00Z",
      endRecorded: true,
      paperCount: 30,
      included: 10,
      excluded: 15,
      needsReview: 5,
      failed: 0,
      frontendCommit: "abc",
      serviceCommit: "abc",
      localChanges: false,
      config: null,
      criteria: { researchQuestions: [], inclusionCriteria: [], exclusionCriteria: [] },
      importBatch: null,
      failedVotes,
    } satisfies RunRecord;
    const shown = text(<ScreeningRuns studyId="s" runs={[run]} />);
    expect(shown).toContain(
      "claude-haiku: 3 of 90 votes failed, on 1 paper 2 × the model declined to answer 1 × 429",
    );
  });
});
