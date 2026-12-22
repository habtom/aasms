import { describe, expect, it } from "vitest";
import { cutText, textWidth, wrapText } from "./svg-text";

describe("text in figures", () => {
  it("breaks at words, and cuts what does not fit", () => {
    expect(wrapText("Evaluation research", 60, 11)).toEqual(["Evaluation", "research"]);
    const lines = wrapText("A very long name of a category that goes on and on and on", 60, 11, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
    expect(wrapText("Neurosymbolicarchitectures", 60, 11)[0]).toMatch(/…$/);
    for (const line of lines) expect(textWidth(line, 11)).toBeLessThanOrEqual(60);
    expect(cutText("short", 100, 11)).toBe("short");
  });
});
