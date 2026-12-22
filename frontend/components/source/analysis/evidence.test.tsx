// @vitest-environment node
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EvidenceQuote, MarkedText, quoteMarks } from "./evidence";

describe("EvidenceQuote", () => {
  it("shows the words and warns when they are not in the text", () => {
    const found = renderToStaticMarkup(<EvidenceQuote quote="a hybrid planner" found />);
    expect(found).toContain("a hybrid planner");
    expect(found).not.toContain("quote-not-found");
    const missing = renderToStaticMarkup(<EvidenceQuote quote="a robot" found={false} />);
    expect(missing).toContain("not in the text the model was given");
    expect(renderToStaticMarkup(<EvidenceQuote quote={null} found={null} />)).toBe("");
  });
});

describe("quoteMarks", () => {
  it("collects every vote's quote with its criterion, in either spelling", () => {
    const marks = quoteMarks({
      inclusionCriteria: [
        {
          criterion: "Plans over a long horizon",
          voting_details: { votes: [{ quote: "long tasks" }, { quote: "" }] },
        } as never,
        { criterion: "IC7: hybrid", quote: "a hybrid planner" },
      ],
      exclusionCriteria: [{ criterion: "Secondary study" }],
    });
    expect(marks).toEqual([
      { quote: "long tasks", label: "I1" },
      { quote: "a hybrid planner", label: "IC7" },
    ]);
    const html = renderToStaticMarkup(
      <MarkedText text="Agents do long tasks with a hybrid planner." marks={marks} />,
    );
    expect(html).toContain('title="Quoted for I1"');
    expect(html).toContain(">IC7</sup>");
    expect(html.replace(/<sup.*?<\/sup>/g, "").replace(/<[^>]+>/g, "")).toBe(
      "Agents do long tasks with a hybrid planner.",
    );
  });
});
