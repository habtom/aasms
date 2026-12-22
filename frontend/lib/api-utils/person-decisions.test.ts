import { describe, it, expect } from "vitest";
import {
  finalDecisionAfterPersonSets,
  personPlacement,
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
        personDecisions: {
          create: { fromStatus: "EXCLUDED", toStatus: "PENDING", stage: "ABSTRACT" },
        },
      },
    );
  });

  it("logs nothing when the status stays, as on a metadata save", () => {
    expect(personStatusChange({ status: "PENDING", finalDecision: null }, "PENDING")).toBeNull();
  });
});

describe("personPlacement", () => {
  const kept = { status: "PENDING" as const, hasPdf: false };

  it("settles the paper and says who decided and why", () => {
    expect(
      personPlacement(kept, "EXCLUDED", { reason: "E1", note: "a keynote" }, "0000-1"),
    ).toMatchObject({
      status: "EXCLUDED",
      finalDecision: "EXCLUDE",
      needsPdf: false,
      decisionRationale: "Excluded by a person (E1): a keynote",
      personDecisions: {
        create: { fromStatus: "PENDING", toStatus: "EXCLUDED", decidedBy: "0000-1" },
      },
    });
  });

  it("logs a decision that leaves the paper where the tool had put it", () => {
    const included = { status: "INCLUDED" as const, hasPdf: true };
    expect(personPlacement(included, "INCLUDED", {})).toMatchObject({
      status: "INCLUDED",
      finalDecision: "INCLUDE",
      personDecisions: { create: { fromStatus: "INCLUDED", toStatus: "INCLUDED" } },
    });
    // Its classification is not lost
    const classified = { status: "CLASSIFIED" as const, hasPdf: true };
    expect(personPlacement(classified, "INCLUDED", {}).status).toBe("CLASSIFIED");
  });

  it("keeps what the person had read, or works it out from how far the paper has come", () => {
    const stage = (...given: Parameters<typeof personPlacement>) =>
      personPlacement(...given).personDecisions.create.stage;
    expect(stage(kept, "EXCLUDED", { stage: "FULL_TEXT" })).toBe("FULL_TEXT");
    expect(stage(kept, "EXCLUDED", {})).toBe("ABSTRACT");
    expect(stage({ ...kept, status: "INCLUDED" }, "EXCLUDED", {})).toBe("FULL_TEXT");
    expect(
      stage({ ...kept, status: "NEEDS_REVIEW", fullTextVerdict: "REVIEW" }, "EXCLUDED", {}),
    ).toBe("FULL_TEXT");
  });

  it("asks for the PDF of a paper that is kept for the full text", () => {
    const excluded = { status: "EXCLUDED" as const, hasPdf: false };
    expect(personPlacement(excluded, "PENDING", {})).toMatchObject({
      finalDecision: null,
      needsPdf: true,
    });
    expect(personPlacement({ ...excluded, hasPdf: true }, "PENDING", {}).needsPdf).toBe(false);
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
      personDecisions: {
        create: { fromStatus: "CLASSIFIED", toStatus: "CLASSIFIED", stage: "ABSTRACT" },
      },
    });
    expect(personReadingChange({ status: "CLASSIFIED", hasPdf: true }, "EXCLUDE", {}).status).toBe(
      "EXCLUDED",
    );
  });

  it("settles a paper that the full-text screening left open", () => {
    const open = { status: "NEEDS_REVIEW" as const, hasPdf: true, fullTextVerdict: "REVIEW" };
    expect(personReadingChange(open, "INCLUDE", {})).toMatchObject({
      status: "INCLUDED",
      finalDecision: "INCLUDE",
      needsPdf: false,
      decisionRationale: "Included by a person on its full text",
    });
    expect(personReadingChange(open, "EXCLUDE", { reason: "E1" }).status).toBe("EXCLUDED");
    // Uncertain: it stays open, and the log says that a person has looked
    expect(personReadingChange(open, "UNCERTAIN", {})).toEqual({
      personDecisions: {
        create: { fromStatus: "NEEDS_REVIEW", toStatus: "NEEDS_REVIEW", stage: "FULL_TEXT" },
      },
    });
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
