import { describe, it, expect } from "vitest";
import {
  finalDecisionAfterPersonSets,
  personReadingChange,
  personStatusChange,
} from "./person-decisions";

describe("finalDecisionAfterPersonSets", () => {
  it("lets a person overturn an exclusion by moving the paper back", () => {
    expect(finalDecisionAfterPersonSets("PENDING", "EXCLUDE")).toBeNull();
    expect(finalDecisionAfterPersonSets("INCLUDED", "EXCLUDE")).toBeNull();
  });

  it("records a person's exclusion as the final decision", () => {
    expect(finalDecisionAfterPersonSets("EXCLUDED", null)).toBe("EXCLUDE");
    expect(finalDecisionAfterPersonSets("EXCLUDED", "INCLUDE")).toBe("EXCLUDE");
  });

  it("keeps an inclusion when the paper stays included", () => {
    expect(finalDecisionAfterPersonSets("CLASSIFIED", "INCLUDE")).toBe("INCLUDE");
  });
});

describe("personStatusChange", () => {
  it("logs the change with its old and new status", () => {
    expect(personStatusChange({ status: "EXCLUDED", finalDecision: "EXCLUDE" }, "PENDING")).toEqual(
      {
        status: "PENDING",
        finalDecision: null,
        personDecisions: { create: { fromStatus: "EXCLUDED", toStatus: "PENDING" } },
      },
    );
  });

  it("logs nothing when the status stays, as on a metadata save", () => {
    expect(personStatusChange({ status: "PENDING", finalDecision: null }, "PENDING")).toBeNull();
  });
});

describe("personReadingChange", () => {
  it("sends included and uncertain papers on to the full text, and logs who and why", () => {
    const open = { status: "NEEDS_REVIEW" as const, hasPdf: false };
    expect(personReadingChange(open, "UNCERTAIN", { note: "horizon?" }, "0000-1")).toMatchObject({
      status: "PENDING",
      finalDecision: null,
      needsPdf: true,
      decisionRationale: "Kept by a person, uncertain: horizon?",
      personDecisions: {
        create: {
          fromStatus: "NEEDS_REVIEW",
          toStatus: "PENDING",
          decidedBy: "0000-1",
          note: "horizon?",
        },
      },
    });
    expect(personReadingChange({ ...open, hasPdf: true }, "INCLUDE", {}).needsPdf).toBe(false);
  });

  it("does not send a paper back whose full text has been read", () => {
    const change = personReadingChange({ status: "CLASSIFIED", hasPdf: true }, "INCLUDE", {});
    expect(change).toEqual({
      personDecisions: { create: { fromStatus: "CLASSIFIED", toStatus: "CLASSIFIED" } },
    });
    expect(personReadingChange({ status: "CLASSIFIED", hasPdf: true }, "EXCLUDE", {}).status).toBe(
      "EXCLUDED",
    );
  });

  it("excludes for the criterion the person names", () => {
    expect(
      personReadingChange({ status: "EXCLUDED", hasPdf: false }, "EXCLUDE", { reason: "I2" }),
    ).toMatchObject({
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
      needsPdf: false,
      decisionRationale: "Excluded by a person (I2)",
      // Logged although the status stays the same: the person has now decided
      personDecisions: { create: { toStatus: "EXCLUDED", reason: "I2" } },
    });
  });
});
