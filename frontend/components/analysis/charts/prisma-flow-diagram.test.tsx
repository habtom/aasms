// @vitest-environment node
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PrismaFlowDiagram, reasonLine } from "./prisma-flow-diagram";

const counts = {
  totalRecordsIdentified: 120,
  duplicatesRemoved: 20,
  otherSourcesIdentified: 0,
  totalSources: 100,
  includedSources: 30,
  excludedSources: 70,
  classifiedSources: 10,
};

describe("PrismaFlowDiagram", () => {
  it("lists the exclusion reasons in the excluded box and in a table", () => {
    const html = renderToStaticMarkup(
      <PrismaFlowDiagram
        {...counts}
        exclusionReasons={[
          { key: "I1", label: "I1", text: "Long-horizon planning", papers: 50, excludedBy: 55 },
          { key: "E1", label: "E1", text: "Secondary study", papers: 0, excludedBy: 4 },
          { key: "person", label: "", text: "Excluded by a person", papers: 20, excludedBy: 20 },
        ]}
      />,
    );
    // In the box, the reasons that are someone's first
    expect(html).toContain("I1 Long-horizon planning (n = 50)");
    expect(html).toContain("Excluded by a person (n = 20)");
    expect(html).not.toContain("Secondary study (n = 0)");
    // In the table, every reason
    expect(html).toContain("Secondary study");
    expect(html).toContain("Each of the 70 excluded papers counts once");
  });

  it("draws the diagram as before without reasons", () => {
    const html = renderToStaticMarkup(<PrismaFlowDiagram {...counts} />);
    expect(html).toContain("Records excluded");
    expect(html).not.toContain("Reason for exclusion");
  });

  it("shortens a long criterion in the box", () => {
    expect(
      reasonLine({
        key: "I2",
        label: "I2",
        text: "The paper proposes or evaluates a hybrid architecture for planning",
        papers: 7,
        excludedBy: 7,
      }),
    ).toBe("I2 The paper proposes or evaluates a… (n = 7)");
  });
});
