import { describe, it, expect } from "vitest";
import {
  auditSampleSize,
  buildAuditOverview,
  drawSample,
  isEligibleForAudit,
  nextAuditStep,
  seededRandom,
  type AuditDrawInfo,
  type AuditOverviewSource,
} from "./audit";

const agreed = { votingEnabled: true, votingSummary: { split_decisions: 0 } };
const split = { votingEnabled: true, votingSummary: { split_decisions: 1 } };

describe("auditSampleSize", () => {
  it("takes 10% rounded up, so a small import still gets one paper", () => {
    expect(auditSampleSize(0, 0.1)).toBe(0);
    expect(auditSampleSize(1, 0.1)).toBe(1);
    expect(auditSampleSize(5, 0.1)).toBe(1);
    expect(auditSampleSize(25, 0.1)).toBe(3);
    expect(auditSampleSize(500, 0.1)).toBe(50);
  });

  it("is not pushed up by floating point (0.1 * 30 is 3, not 4)", () => {
    expect(auditSampleSize(30, 0.1)).toBe(3);
    expect(auditSampleSize(70, 0.1)).toBe(7);
  });

  it("never draws more papers than there are", () => {
    expect(auditSampleSize(3, 1)).toBe(3);
  });
});

describe("drawSample", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `id-${String(i).padStart(2, "0")}`);

  it("gives the same draw for the same seed, whatever order the ids come in", () => {
    const first = drawSample(ids, 4, 12345);
    expect(drawSample([...ids].reverse(), 4, 12345)).toEqual(first);
    expect(drawSample(ids, 4, 54321)).not.toEqual(first);
  });

  it("draws distinct papers from the pool", () => {
    const drawn = drawSample(ids, 10, 7);
    expect(drawn).toHaveLength(10);
    expect(new Set(drawn).size).toBe(10);
    drawn.forEach((id) => expect(ids).toContain(id));
  });

  it("reaches every paper over many seeds", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) drawSample(ids, 1, seed).forEach((id) => seen.add(id));
    expect(seen.size).toBe(ids.length);
  });
});

describe("seededRandom", () => {
  it("stays in [0, 1) and repeats for the same seed", () => {
    const a = seededRandom(99);
    const b = seededRandom(99);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      expect(b()).toBe(x);
    }
  });
});

describe("isEligibleForAudit", () => {
  it("takes exclusions the models agreed on that were not drawn yet", () => {
    expect(isEligibleForAudit({ id: "a", screeningVerdict: "EXCLUDE", analysis: agreed })).toBe(
      true,
    );
    // Without voting there is nothing to split on
    expect(isEligibleForAudit({ id: "b", screeningVerdict: "EXCLUDE", analysis: null })).toBe(true);
  });

  it("leaves out split votes, other verdicts and papers already drawn", () => {
    expect(isEligibleForAudit({ id: "a", screeningVerdict: "EXCLUDE", analysis: split })).toBe(
      false,
    );
    expect(isEligibleForAudit({ id: "b", screeningVerdict: "INCLUDE", analysis: agreed })).toBe(
      false,
    );
    expect(isEligibleForAudit({ id: "c", screeningVerdict: "REVIEW", analysis: agreed })).toBe(
      false,
    );
    expect(
      isEligibleForAudit({
        id: "d",
        screeningVerdict: "EXCLUDE",
        auditDrawId: "draw-1",
        analysis: agreed,
      }),
    ).toBe(false);
  });
});

function drawInfo(overrides: Partial<AuditDrawInfo> = {}): AuditDrawInfo {
  return {
    id: "draw-1",
    kind: "SAMPLE",
    fraction: 0.1,
    seed: 42,
    populationSize: 50,
    sampleSize: 5,
    createdAt: "2026-12-21T09:00:00.000Z",
    decided: 0,
    kept: 0,
    ...overrides,
  };
}

describe("nextAuditStep", () => {
  it("waits for the screening to finish before drawing", () => {
    expect(nextAuditStep({ eligible: 40, unscreened: 3, sample: null, full: null })).toBe("wait");
    expect(nextAuditStep({ eligible: 40, unscreened: 0, sample: null, full: null })).toBe("draw");
    expect(nextAuditStep({ eligible: 0, unscreened: 0, sample: null, full: null })).toBe("none");
  });

  it("asks to read the sample, then is done when it found no wrong exclusion", () => {
    const base = { eligible: 45, unscreened: 0, full: null };
    expect(nextAuditStep({ ...base, sample: drawInfo({ decided: 3 }) })).toBe("check");
    expect(nextAuditStep({ ...base, sample: drawInfo({ decided: 5 }) })).toBe("done");
  });

  it("applies the batch rule after a paper that should have been kept", () => {
    const sample = drawInfo({ decided: 5, kept: 1 });
    expect(nextAuditStep({ eligible: 45, unscreened: 0, sample, full: null })).toBe("check_all");
    const full = drawInfo({ id: "draw-2", kind: "FULL", seed: null, sampleSize: 45 });
    expect(nextAuditStep({ eligible: 0, unscreened: 0, sample, full })).toBe("check");
    expect(
      nextAuditStep({ eligible: 0, unscreened: 0, sample, full: { ...full, decided: 45 } }),
    ).toBe("done");
  });
});

describe("buildAuditOverview", () => {
  const source = (overrides: Partial<AuditOverviewSource>): AuditOverviewSource => ({
    id: "s",
    importBatchId: "b1",
    status: "EXCLUDED",
    screeningVerdict: "EXCLUDE",
    auditDrawId: null,
    auditDecision: null,
    analysis: agreed,
    ...overrides,
  });

  it("gives the state for each import, imports first and in their order", () => {
    const overview = buildAuditOverview(
      [
        source({ id: "a", importBatchId: null }),
        source({ id: "b", importBatchId: "b2" }),
        source({ id: "c", importBatchId: "b2", analysis: split }),
        source({ id: "d", importBatchId: "b1", auditDrawId: "draw-1", auditDecision: "INCLUDE" }),
        source({ id: "e", importBatchId: "b1" }),
        source({
          id: "f",
          importBatchId: "b1",
          status: "ANALYZING_INCLUSION",
          screeningVerdict: null,
        }),
      ],
      [
        {
          id: "draw-1",
          importBatchId: "b1",
          kind: "SAMPLE",
          fraction: 0.1,
          seed: 7,
          populationSize: 2,
          sampleSize: 1,
          createdAt: new Date("2026-12-21T09:00:00Z"),
        },
      ],
      [
        { id: "b1", fileName: "ieee.csv", databaseSource: "IEEE" },
        { id: "b2", fileName: "scopus.csv", databaseSource: "SCOPUS" },
        { id: "b3", fileName: "acm.bib", databaseSource: "ACM" },
      ],
    );

    expect(overview.map((b) => b.importBatchId)).toEqual(["b1", "b2", null]);
    expect(overview[0]).toMatchObject({
      label: "ieee.csv (IEEE)",
      eligible: 1,
      unscreened: 1,
      sample: { decided: 1, kept: 1, seed: 7, createdAt: "2026-12-21T09:00:00.000Z" },
      full: null,
      next: "check_all",
    });
    // The split exclusion of b2 is not drawn
    expect(overview[1]).toMatchObject({ eligible: 1, next: "draw" });
    expect(overview[2]).toMatchObject({ label: "Papers not from an import", eligible: 1 });
  });
});
