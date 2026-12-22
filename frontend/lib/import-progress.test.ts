import { describe, it, expect } from "vitest";
import { screeningIssuesNote } from "./import-progress";

describe("screeningIssuesNote", () => {
  it("says nothing when every paper was decided", () => {
    expect(screeningIssuesNote({ needsReview: 0, errors: 0 })).toBeNull();
  });

  it("counts papers to review", () => {
    expect(screeningIssuesNote({ needsReview: 1, errors: 0 })).toBe(
      "1 needs review (a criterion stayed open)",
    );
    expect(screeningIssuesNote({ needsReview: 3, errors: 0 })).toBe(
      "3 need review (a criterion stayed open)",
    );
  });

  it("counts papers that could not be screened", () => {
    expect(screeningIssuesNote({ needsReview: 2, errors: 1 })).toBe(
      "2 need review (a criterion stayed open); 1 could not be screened",
    );
  });
});
