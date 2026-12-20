import { describe, it, expect } from "vitest";
import { finalDecisionAfterPersonSets, personStatusChange } from "./person-decisions";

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
