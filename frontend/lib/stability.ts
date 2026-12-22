/**
 * The stability check: a random sample of screened papers screened once more with the
 * set-up of the day, compared with the screening's stored result. It measures how
 * often the models change their minds (test-retest), by verdict, by criterion and by
 * model. Half the sample comes from the papers the screening passed on (kept or left
 * for review) and half from those it excluded, so both directions are measured; the
 * overall agreement and kappa are weighted back to the study's numbers.
 */
import { drawSample } from "@/lib/audit";
import { wilson, type Rate } from "@/lib/evaluation";
import { criterionName } from "@/lib/plain-verdict";
import { voteAnswer } from "@/lib/votes";

export type Verdict = "INCLUDE" | "EXCLUDE" | "REVIEW";
export const VERDICTS: Verdict[] = ["INCLUDE", "REVIEW", "EXCLUDE"];

export const DEFAULT_STABILITY_SAMPLE = 50;
export const MAX_STABILITY_SAMPLE = 400;

/** One vote, compact: decision null when the vote failed or was "unclear". */
export interface CompactVote {
  provider: string;
  model: string | null;
  decision: boolean | null;
  /** The model answered "unclear": a valid vote, unlike a failed one */
  unclear?: boolean;
}

/** One criterion of one screening: met, not met or undecided (null), and its votes. */
export interface CompactCriterion {
  met: boolean | null;
  votes: CompactVote[];
}

export interface CompactResult {
  inclusion: CompactCriterion[];
  exclusion: CompactCriterion[];
}

interface StoredVote {
  provider?: string;
  model?: string | null;
  decision?: boolean | null;
  error?: string | null;
}

interface StoredCriterion {
  decision?: boolean;
  fulfilled?: boolean;
  undecided?: boolean;
  votingDetails?: { votes?: StoredVote[] } | null;
  voting_details?: { votes?: StoredVote[] } | null;
}

function compactCriterion(c: StoredCriterion): CompactCriterion {
  const votes = (c.votingDetails ?? c.voting_details)?.votes ?? [];
  return {
    met: c.undecided ? null : Boolean(c.decision ?? c.fulfilled),
    votes: votes.map((v) => {
      const answer = voteAnswer(v);
      return {
        provider: v.provider ?? "",
        model: v.model ?? null,
        decision: answer === "yes" ? true : answer === "no" ? false : null,
        ...(answer === "unclear" ? { unclear: true } : {}),
      };
    }),
  };
}

/** The criteria of a stored analysis or a screening result, without the reasoning. */
export function compactResult(inclusion: unknown, exclusion: unknown): CompactResult | null {
  if (!Array.isArray(inclusion) || !Array.isArray(exclusion)) return null;
  if (inclusion.length === 0 && exclusion.length === 0) return null;
  return {
    inclusion: (inclusion as StoredCriterion[]).map(compactCriterion),
    exclusion: (exclusion as StoredCriterion[]).map(compactCriterion),
  };
}

const passedOn = (verdict: Verdict) => verdict !== "EXCLUDE";
const hasFailed = (vote: CompactVote) => vote.decision === null && !vote.unclear;

/**
 * The sample: half (rounded up) from the papers the screening passed on and half from
 * those it excluded, each a seeded random draw; a group with too few papers gives
 * all it has and the other group fills the rest.
 */
export function drawStabilitySample(
  candidates: { id: string; verdict: Verdict }[],
  size: number,
  seed: number,
): { ids: string[]; passedOnPopulation: number; excludedPopulation: number } {
  const passed = candidates.filter((c) => passedOn(c.verdict)).map((c) => c.id);
  const excluded = candidates.filter((c) => !passedOn(c.verdict)).map((c) => c.id);
  const total = Math.min(size, candidates.length);
  let fromPassed = Math.min(Math.ceil(total / 2), passed.length);
  const fromExcluded = Math.min(total - fromPassed, excluded.length);
  fromPassed = Math.min(total - fromExcluded, passed.length);
  return {
    ids: [...drawSample(passed, fromPassed, seed), ...drawSample(excluded, fromExcluded, seed)],
    passedOnPopulation: passed.length,
    excludedPopulation: excluded.length,
  };
}

export interface StabilityPaperData {
  sourceId: string;
  title: string;
  firstVerdict: Verdict;
  firstResult: CompactResult | null;
  secondVerdict: Verdict | null;
  secondResult: CompactResult | null;
  error: string | null;
}

export interface CriterionStability {
  type: "inclusion" | "exclusion";
  label: string;
  text: string;
  /** Papers where both screenings decided the criterion */
  compared: number;
  /** ... and decided it differently */
  flipped: number;
  /** Papers where either screening left it undecided */
  undecided: number;
}

export interface ModelStability {
  provider: string;
  /** The model, or "first -> second" when the two screenings used different ones */
  model: string;
  /** Votes on the same criterion of the same paper, both valid */
  compared: number;
  flipped: number;
  /** Pairs where either vote failed */
  failed: number;
}

export interface StabilityReport {
  sample: number;
  /** The sample by the first verdict: passed on (kept or to review) or excluded */
  drawn: { passedOn: number; excluded: number };
  screened: number;
  failed: number;
  waiting: number;
  /** First verdict (rows) against second verdict (columns), screened papers */
  table: Record<Verdict, Record<Verdict, number>>;
  /** Same verdict (kept, review or excluded) in the sample */
  sameVerdict: Rate | null;
  /** Of the papers the screening passed on, the share passed on again */
  passedOnAgain: Rate | null;
  /** Of the papers it excluded, the share excluded again */
  excludedAgain: Rate | null;
  /** Agreement on passed on or excluded, weighted to the study's papers */
  weightedAgreement: number | null;
  /** Cohen's kappa on passed on or excluded, weighted to the study's papers */
  weightedKappa: number | null;
  criteria: CriterionStability[];
  models: ModelStability[];
  /** Papers whose verdict changed */
  changed: { sourceId: string; title: string; first: Verdict; second: Verdict }[];
}

/** Cohen's kappa of a 2x2 table of (weighted) counts: a and d agree. */
export function kappaOf(a: number, b: number, c: number, d: number): number | null {
  const total = a + b + c + d;
  if (total <= 0) return null;
  const observed = (a + d) / total;
  const expected = ((a + b) * (a + c) + (c + d) * (b + d)) / (total * total);
  return expected >= 1 ? null : (observed - expected) / (1 - expected);
}

export function compareStability(
  papers: StabilityPaperData[],
  population: { passedOn: number; excluded: number },
  criteria: { inclusion: string[]; exclusion: string[] },
): StabilityReport {
  const table = Object.fromEntries(
    VERDICTS.map((first) => [first, Object.fromEntries(VERDICTS.map((v) => [v, 0]))]),
  ) as Record<Verdict, Record<Verdict, number>>;
  const screened = papers.filter((p) => p.secondVerdict !== null);
  for (const p of screened) table[p.firstVerdict][p.secondVerdict!]++;

  const same = screened.filter((p) => p.firstVerdict === p.secondVerdict).length;
  const firstPassed = screened.filter((p) => passedOn(p.firstVerdict));
  const firstExcluded = screened.filter((p) => !passedOn(p.firstVerdict));
  const passedAgain = firstPassed.filter((p) => passedOn(p.secondVerdict!)).length;
  const excludedAgain = firstExcluded.filter((p) => !passedOn(p.secondVerdict!)).length;

  // The 2x2 table weighted back to the study: each group by its share of the papers
  const wP = firstPassed.length > 0 ? population.passedOn / firstPassed.length : 0;
  const wE = firstExcluded.length > 0 ? population.excluded / firstExcluded.length : 0;
  const a = wP * passedAgain;
  const b = wP * (firstPassed.length - passedAgain);
  const c = wE * (firstExcluded.length - excludedAgain);
  const d = wE * excludedAgain;
  const weightedTotal = a + b + c + d;

  // By criterion and by model, where both screenings judged the same criteria
  const byCriterion = new Map<string, CriterionStability>();
  const byModel = new Map<string, ModelStability>();
  const criterionEntry = (type: "inclusion" | "exclusion", index: number) => {
    const key = `${type}:${index}`;
    let entry = byCriterion.get(key);
    if (!entry) {
      const texts = type === "inclusion" ? criteria.inclusion : criteria.exclusion;
      const name = criterionName(texts[index], type === "inclusion" ? "I" : "E", index);
      entry = { type, label: name.label, text: name.text, compared: 0, flipped: 0, undecided: 0 };
      byCriterion.set(key, entry);
    }
    return entry;
  };
  for (const p of screened) {
    const first = p.firstResult;
    const second = p.secondResult;
    if (!first || !second) continue;
    for (const type of ["inclusion", "exclusion"] as const) {
      if (first[type].length !== second[type].length) continue;
      first[type].forEach((c1, index) => {
        const c2 = second[type][index];
        const entry = criterionEntry(type, index);
        if (c1.met === null || c2.met === null) entry.undecided++;
        else {
          entry.compared++;
          if (c1.met !== c2.met) entry.flipped++;
        }
        for (const v1 of c1.votes) {
          const v2 = c2.votes.find((v) => v.provider === v1.provider);
          if (!v2) continue;
          const model =
            v1.model === v2.model ? (v1.model ?? "") : `${v1.model ?? "?"} -> ${v2.model ?? "?"}`;
          const key = `${v1.provider}|${model}`;
          const stats = byModel.get(key) ?? {
            provider: v1.provider,
            model,
            compared: 0,
            flipped: 0,
            failed: 0,
          };
          if (hasFailed(v1) || hasFailed(v2)) stats.failed++;
          else {
            stats.compared++;
            if (v1.decision !== v2.decision) stats.flipped++;
          }
          byModel.set(key, stats);
        }
      });
    }
  }

  return {
    sample: papers.length,
    drawn: {
      passedOn: papers.filter((p) => passedOn(p.firstVerdict)).length,
      excluded: papers.filter((p) => !passedOn(p.firstVerdict)).length,
    },
    screened: screened.length,
    failed: papers.filter((p) => p.secondVerdict === null && p.error).length,
    waiting: papers.filter((p) => p.secondVerdict === null && !p.error).length,
    table,
    sameVerdict: wilson(same, screened.length),
    passedOnAgain: wilson(passedAgain, firstPassed.length),
    excludedAgain: wilson(excludedAgain, firstExcluded.length),
    weightedAgreement: weightedTotal > 0 ? (a + d) / weightedTotal : null,
    weightedKappa: kappaOf(a, b, c, d),
    criteria: [...byCriterion.values()].sort((x, y) =>
      x.type === y.type ? 0 : x.type === "inclusion" ? -1 : 1,
    ),
    models: [...byModel.values()].sort((x, y) => x.provider.localeCompare(y.provider)),
    changed: screened
      .filter((p) => p.firstVerdict !== p.secondVerdict)
      .map((p) => ({
        sourceId: p.sourceId,
        title: p.title,
        first: p.firstVerdict,
        second: p.secondVerdict!,
      })),
  };
}

interface RunConfigLike {
  models?: { provider?: string; model?: string }[];
  promptFingerprint?: string | null;
  mode?: string;
  voting?: boolean;
}

/**
 * Whether the second screening ran with the set-up of the first: the same models,
 * mode and prompt wording. Differences mean a changed verdict may come from the
 * change, not from chance.
 */
export function setupNotes(
  firstRuns: (RunConfigLike | null)[],
  second: RunConfigLike | null,
): string[] {
  const known = firstRuns.filter((c): c is RunConfigLike => !!c);
  if (!second) return ["The set-up of the second screening is not on record."];
  if (known.length === 0) {
    return [
      "The set-up of the first screening is not on record (one model alone, or papers screened before runs were kept), so the two cannot be compared.",
    ];
  }
  const models = (c: RunConfigLike) =>
    (c.models ?? [])
      .map((m) => `${m.provider}: ${m.model}`)
      .sort()
      .join(", ");
  const notes: string[] = [];
  const firstModels = [...new Set(known.map(models))];
  if (firstModels.length > 1 || firstModels[0] !== models(second)) {
    notes.push(
      `The models differ: first ${firstModels.join(" / ") || "unknown"}; second ${models(second) || "unknown"}.`,
    );
  }
  const fingerprints = [...new Set(known.map((c) => c.promptFingerprint ?? "unknown"))];
  if (fingerprints.length > 1 || fingerprints[0] !== (second.promptFingerprint ?? "unknown")) {
    notes.push(
      `The prompt wording differs (fingerprint ${fingerprints.join(" / ")} first, ${second.promptFingerprint ?? "unknown"} second).`,
    );
  }
  const modes = [...new Set(known.map((c) => `${c.mode}${c.voting ? ", voting" : ""}`))];
  const secondMode = `${second.mode}${second.voting ? ", voting" : ""}`;
  if (modes.length > 1 || modes[0] !== secondMode) {
    notes.push(`The screening mode differs: first ${modes.join(" / ")}; second ${secondMode}.`);
  }
  return notes;
}
