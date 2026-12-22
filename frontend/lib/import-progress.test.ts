import { describe, it, expect } from "vitest";
import { screeningIssuesNote } from "./import-progress";

describe("screeningIssuesNote", () => {
  it("says nothing when every paper was screened", () => {
    expect(screeningIssuesNote({ errors: 0 })).toBeNull();
  });

  it("counts the papers that could not be screened, and says what to do", () => {
    expect(screeningIssuesNote({ errors: 1 })).toBe(
      "1 paper could not be screened. The Sources page offers to screen them again.",
    );
    expect(screeningIssuesNote({ errors: 3 })).toContain("3 papers could not be screened");
  });
});
