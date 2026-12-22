import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { groupExclusionReasons, type ExclusionReasonRow } from "./exclusion-reasons";

const criteria = {
  inclusion: ["Addresses long-horizon task planning", "Peer reviewed"],
  exclusion: ["Secondary study", "Not in English"],
};

const row = (
  sourceId: string,
  kind: "I" | "E" | null,
  ord: number | null,
  text: string | null,
  personStatus: string | null = null,
): ExclusionReasonRow => ({ sourceId, kind, ord, text, personStatus });

describe("groupExclusionReasons", () => {
  it("counts each paper once, under its first reason in criteria order", () => {
    const { excluded, reasons } = groupExclusionReasons(
      [
        // Fails I2 and meets E1: counts under I2
        row("p1", "E", 1, "Secondary study"),
        row("p1", "I", 2, "Peer reviewed"),
        row("p2", "I", 1, "Addresses long-horizon task planning"),
        row("p3", "E", 1, "Secondary study"),
        row("p4", "I", 1, "Addresses long-horizon task planning"),
        row("p4", "I", 2, "Peer reviewed"),
      ],
      criteria,
    );
    expect(excluded).toBe(4);
    expect(reasons).toEqual([
      {
        key: "I1",
        label: "I1",
        text: "Addresses long-horizon task planning",
        papers: 2,
        excludedBy: 2,
      },
      { key: "I2", label: "I2", text: "Peer reviewed", papers: 1, excludedBy: 2 },
      { key: "E1", label: "E1", text: "Secondary study", papers: 1, excludedBy: 2 },
    ]);
  });

  it("counts a paper under the criterion the person named, whatever the models said", () => {
    const { reasons } = groupExclusionReasons(
      [
        { ...row("p1", "I", 1, criteria.inclusion[0], "EXCLUDED"), personReason: "E1" },
        { ...row("p2", null, null, null, "EXCLUDED"), personReason: "E1" },
        // A reason that is no criterion of the study counts as a person's exclusion
        { ...row("p3", null, null, null, "EXCLUDED"), personReason: "I9" },
        // Kept again by the person: the reason no longer stands
        { ...row("p4", "I", 2, criteria.inclusion[1], "PENDING"), personReason: "E1" },
      ],
      criteria,
    );
    expect(reasons.map((r) => [r.key, r.papers, r.excludedBy])).toEqual([
      ["I2", 1, 1],
      ["E1", 2, 2],
      ["person", 1, 1],
    ]);
  });

  it("counts papers a person excluded and papers without a recorded reason", () => {
    const { excluded, reasons } = groupExclusionReasons(
      [
        row("p1", null, null, null, "EXCLUDED"),
        row("p2", null, null, null, null),
        row("p3", null, null, null, "PENDING"),
        row("p4", "E", 2, "Not in English", "EXCLUDED"),
      ],
      criteria,
    );
    expect(excluded).toBe(4);
    expect(reasons.map((r) => [r.key, r.papers])).toEqual([
      ["E2", 1],
      ["person", 1],
      ["none", 2],
    ]);
  });

  it("labels criteria by the study's current order and marks earlier wordings", () => {
    const { reasons } = groupExclusionReasons(
      [
        // Stored as the analysis's second criterion, but it is I1 in the study now
        row("p1", "I", 2, "Addresses  long-horizon task planning"),
        // A wording the study no longer has
        row("p2", "I", 1, "Addresses planning"),
        // A label in the criterion's own text
        row("p3", "E", 1, "EC7: Short paper"),
      ],
      criteria,
    );
    expect(reasons.map((r) => [r.label, r.text, r.earlierWording ?? false])).toEqual([
      ["I1", "Addresses long-horizon task planning", false],
      ["I1", "Addresses planning", true],
      ["EC7", "EC7: Short paper", true],
    ]);
  });

  it("returns nothing for a study without exclusions", () => {
    expect(groupExclusionReasons([], criteria)).toEqual({ excluded: 0, reasons: [] });
  });
});
