// @vitest-environment node
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { InclusionExclusionView } from "./inclusion-exclusion-view";

describe("InclusionExclusionView", () => {
  it("states the verdict in plain words, from an analysis as the python service stores it", () => {
    const html = renderToStaticMarkup(
      <InclusionExclusionView
        analysis={{
          inclusionRecommendation: false,
          inclusionReasoning: "",
          exclusionReasoning: "",
          confidenceScore: 0.9,
          inclusionCriteria: [
            {
              criterion: "Addresses long-horizon planning",
              decision: false,
              votingDetails: {
                votes: [
                  { provider: "claude", decision: false, confidence: 0.9 },
                  { provider: "openai", decision: false, confidence: 0.8 },
                  { provider: "gemini", decision: true, confidence: 0.6 },
                ],
                agreementRatio: 2 / 3,
                voteCount: 2,
                totalVoters: 3,
              },
            },
          ],
          exclusionCriteria: [],
        }}
      />,
    );
    expect(html).toContain(
      "The tool excludes this paper: it does not meet I1 (Addresses long-horizon planning). " +
        "The models decided I1 by 2 of 3 votes. So the exclusion rests on a split vote.",
    );
  });

  it("shows no sentence while the analysis runs", () => {
    const html = renderToStaticMarkup(
      <InclusionExclusionView
        loading
        analysis={{
          inclusionRecommendation: false,
          inclusionReasoning: "",
          exclusionReasoning: "",
          confidenceScore: 0,
          inclusionCriteria: [],
          exclusionCriteria: [],
        }}
      />,
    );
    expect(html).not.toContain("plain-verdict");
  });
});
