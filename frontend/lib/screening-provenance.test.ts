import { describe, it, expect } from "vitest";
import { screeningProvenance, statusLabel } from "./screening-provenance";

describe("statusLabel", () => {
  it("reads like a word", () => {
    expect(statusLabel("NEEDS_REVIEW")).toBe("Needs review");
    expect(statusLabel("PENDING")).toBe("Pending");
  });
});

describe("screeningProvenance", () => {
  it("says what the tool decided", () => {
    expect(screeningProvenance("EXCLUDE", null)).toBe(
      "Title and abstract screening: excluded by the tool.",
    );
  });

  it("adds what a person decided afterwards", () => {
    expect(
      screeningProvenance("EXCLUDE", { toStatus: "PENDING", createdAt: "2026-12-21T09:30:00Z" }),
    ).toBe(
      "Title and abstract screening: excluded by the tool. A person set the status to Pending on 21 Dec 2026.",
    );
  });

  it("says nothing for a paper the screening never saw", () => {
    expect(screeningProvenance(null, null)).toBeNull();
  });

  it("names the person on a server with sign-in", () => {
    expect(
      screeningProvenance("EXCLUDE", {
        toStatus: "PENDING",
        createdAt: "2026-12-21T09:30:00Z",
        decidedByName: "Marc Peñalver",
      }),
    ).toBe(
      "Title and abstract screening: excluded by the tool. Marc Peñalver set the status to Pending on 21 Dec 2026.",
    );
  });
});
