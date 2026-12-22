// @vitest-environment node
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { FlowColumn, StudyFlow } from "@/lib/study-flow";
import { PrismaFlowDiagram, reasonLine } from "./prisma-flow-diagram";

const planning = {
  key: "I1",
  label: "I1",
  text: "Long-horizon planning",
  papers: 50,
  excludedBy: 55,
};
const secondary = { key: "E1", label: "E1", text: "Secondary study", papers: 0, excludedBy: 4 };
const nothing = { papers: 0, byTool: 0, byPerson: 0, reasons: [] };

const main: FlowColumn = {
  identified: [
    { label: "Scopus", records: 100 },
    { label: "IEEE Xplore", records: 20 },
  ],
  open: 0,
  duplicates: 20,
  removed: 0,
  screened: 95,
  waiting: 5,
  outOnAbstract: { papers: 50, byTool: 44, byPerson: 6, reasons: [planning, secondary] },
  sought: 45,
  textMissing: 3,
  assessed: 40,
  textOpen: 2,
  outOnText: nothing,
  included: 40,
};
const flow: StudyFlow = {
  main,
  others: null,
  included: 40,
  classified: 38,
  reasons: [
    { reason: planning, onAbstract: 50, onText: 0 },
    { reason: secondary, onAbstract: 0, onText: 0 },
  ],
};

describe("PrismaFlowDiagram", () => {
  it("shows each step with what left the study there, and what is still open", () => {
    const html = renderToStaticMarkup(<PrismaFlowDiagram flow={flow} />);
    expect(html).toContain("Records identified in databases");
    expect(html).toContain("Scopus (n = 100)");
    expect(html).toContain("Duplicates (n = 20)");
    expect(html).toContain("5 not decided yet");
    expect(html).toContain("By the tool (n = 44), by a person (n = 6)");
    expect(html).toContain("I1 Long-horizon planning (n = 50)");
    expect(html).toContain("Full text not at hand");
    expect(html).toContain("Classified (n = 38)");
    // A reason that is nobody's first is in the table only
    expect(html).not.toContain("Secondary study (n = 0)");
    expect(html).toContain("Secondary study");
    expect(html).not.toContain("by other routes");
  });

  it("puts snowballing next to the databases", () => {
    const others = {
      ...main,
      identified: [{ label: "Snowballing", records: 30 }],
      open: 4,
      removed: 6,
    };
    const html = renderToStaticMarkup(<PrismaFlowDiagram flow={{ ...flow, others }} />);
    expect(html).toContain("Records identified by other routes");
    expect(html).toContain("Snowballing (n = 30)");
    expect(html).toContain("4 not gone through yet");
    expect(html).toContain("Other reasons (n = 6)");
  });

  it("shortens a long criterion in the box", () => {
    const line = reasonLine({
      ...planning,
      text: "The paper proposes or evaluates a hybrid architecture for planning",
      papers: 7,
    });
    expect(line).toMatch(/^I1 The paper proposes or evaluates .*… \(n = 7\)$/);
  });
});
