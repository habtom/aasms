import type { SourceAnalysisSummary } from "@/types/source";
import { getSourceConfidence, isContested } from "@/lib/source-confidence";

/**
 * The check of the screening's exclusions, as the study protocol describes it.
 * Per import, a person reads a random 10% of the exclusions the models agreed on.
 * If one of them should have been kept, the person reads all the other agreed
 * exclusions of that import as well (the batch rule). Exclusions with split votes
 * are never drawn: those are read in full anyway.
 */

export const AUDIT_FRACTION = 0.1;

export type AuditKind = "SAMPLE" | "FULL";

interface VotingAnalysis {
  votingEnabled?: boolean | null;
  votingSummary?: unknown;
}

export interface AuditCandidate {
  id: string;
  screeningVerdict?: string | null;
  auditDrawId?: string | null;
  analysis?: VotingAnalysis | null;
}

/** True when the models split on at least one criterion. */
export function hasSplitVotes(analysis: VotingAnalysis | null | undefined): boolean {
  return isContested(
    getSourceConfidence({ analysis: (analysis ?? null) as SourceAnalysisSummary | null }),
  );
}

/** An exclusion by the screening that the models agreed on and that no draw has picked yet. */
export function isEligibleForAudit(source: AuditCandidate): boolean {
  return (
    source.screeningVerdict === "EXCLUDE" && !source.auditDrawId && !hasSplitVotes(source.analysis)
  );
}

/** How many papers a share of the population comes to: rounded up, so a small import still gets one. */
export function auditSampleSize(population: number, fraction: number): number {
  if (population <= 0 || fraction <= 0) return 0;
  // The small offset keeps 0.1 * 30 (3.0000000000000004 in floating point) at 3
  return Math.min(population, Math.max(1, Math.ceil(population * fraction - 1e-9)));
}

/** mulberry32: a small seeded generator, so the same seed and papers always give the same draw. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draws `size` ids at random. The ids are sorted first, so the order in which the
 * database returns them does not change the draw; then a seeded Fisher-Yates
 * shuffle picks the first `size`.
 */
export function drawSample(ids: string[], size: number, seed: number): string[] {
  const pool = [...ids].sort();
  const random = seededRandom(seed);
  const n = Math.min(size, pool.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

/** A seed of at most six digits, short enough to note in the protocol. */
export function newAuditSeed(): number {
  return Math.floor(Math.random() * 999_999) + 1;
}

export interface AuditDrawInfo {
  id: string;
  kind: AuditKind;
  fraction: number;
  seed: number | null;
  populationSize: number;
  sampleSize: number;
  createdAt: string;
  /** Drawn papers a person has given a verdict on */
  decided: number;
  /** Drawn papers a person says should have been kept */
  kept: number;
}

export type AuditNextStep = "none" | "wait" | "draw" | "check" | "check_all" | "done";

export interface AuditBatchStatus {
  importBatchId: string | null;
  label: string;
  /** Agreed exclusions no draw has picked yet */
  eligible: number;
  /** Papers of the import still waiting for the screening */
  unscreened: number;
  sample: AuditDrawInfo | null;
  full: AuditDrawInfo | null;
  next: AuditNextStep;
}

/** What to do next for one import. */
export function nextAuditStep(
  batch: Pick<AuditBatchStatus, "eligible" | "unscreened" | "sample" | "full">,
): AuditNextStep {
  const { sample, full } = batch;
  if (!sample) {
    if (batch.unscreened > 0) return "wait";
    return batch.eligible > 0 ? "draw" : "none";
  }
  if (sample.decided < sample.sampleSize) return "check";
  if (sample.kept === 0) return "done";
  // The batch rule: the sample found a wrong exclusion, so all the others are read too
  if (!full) return batch.eligible > 0 ? "check_all" : "done";
  return full.decided < full.sampleSize ? "check" : "done";
}

export interface AuditOverviewSource {
  id: string;
  importBatchId: string | null;
  status: string;
  screeningVerdict: string | null;
  auditDrawId: string | null;
  auditDecision: string | null;
  analysis?: VotingAnalysis | null;
}

export interface AuditOverviewDraw {
  id: string;
  importBatchId: string | null;
  kind: AuditKind;
  fraction: number;
  seed: number | null;
  populationSize: number;
  sampleSize: number;
  createdAt: Date | string;
}

export interface AuditOverviewBatch {
  id: string;
  fileName: string;
  databaseSource: string;
}

/** The state of the check for each import that has exclusions, a draw or papers still waiting. */
export function buildAuditOverview(
  sources: AuditOverviewSource[],
  draws: AuditOverviewDraw[],
  batches: AuditOverviewBatch[],
): AuditBatchStatus[] {
  const keys = new Set<string | null>();
  for (const s of sources) {
    if (s.screeningVerdict === "EXCLUDE" || s.status === "ANALYZING_INCLUSION" || s.auditDrawId) {
      keys.add(s.importBatchId);
    }
  }
  for (const d of draws) keys.add(d.importBatchId);

  const drawInfo = (draw: AuditOverviewDraw): AuditDrawInfo => {
    const drawn = sources.filter((s) => s.auditDrawId === draw.id);
    return {
      id: draw.id,
      kind: draw.kind,
      fraction: draw.fraction,
      seed: draw.seed,
      populationSize: draw.populationSize,
      sampleSize: draw.sampleSize,
      createdAt: new Date(draw.createdAt).toISOString(),
      decided: drawn.filter((s) => s.auditDecision).length,
      kept: drawn.filter((s) => s.auditDecision === "INCLUDE").length,
    };
  };

  // Imports in the order they were made, papers not from an import last
  const order = [...batches.map((b) => b.id as string | null), null];
  return order
    .filter((key) => keys.has(key))
    .map((key) => {
      const own = sources.filter((s) => s.importBatchId === key);
      const sampleDraw = draws.find((d) => d.importBatchId === key && d.kind === "SAMPLE");
      const fullDraw = draws.find((d) => d.importBatchId === key && d.kind === "FULL");
      const batch = batches.find((b) => b.id === key);
      const status = {
        importBatchId: key,
        label: batch ? `${batch.fileName} (${batch.databaseSource})` : "Papers not from an import",
        eligible: own.filter(isEligibleForAudit).length,
        unscreened: own.filter((s) => s.status === "ANALYZING_INCLUSION").length,
        sample: sampleDraw ? drawInfo(sampleDraw) : null,
        full: fullDraw ? drawInfo(fullDraw) : null,
      };
      return { ...status, next: nextAuditStep(status) };
    });
}

/** Short label of a person's verdict in the check, for lists and exports. */
export function auditDecisionLabel(decision: string | null | undefined): string {
  if (decision === "EXCLUDE") return "Exclusion right";
  if (decision === "INCLUDE") return "Should be kept";
  return "To check";
}
