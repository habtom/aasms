import { normalizeDoi, normalizeTitle } from "@/lib/import-duplicates";

/**
 * Measuring the title and abstract screening against a person's own decisions on the
 * same papers. The tool passes a paper on when it keeps it or sends it to review, as
 * a person reads both; a person passes it on by including it or being uncertain. Recall
 * is the share of the papers the person passed on that the tool passed on too.
 */

export type HumanDecision = "INCLUDE" | "UNCERTAIN" | "EXCLUDE";
export type ToolVerdict = "INCLUDE" | "EXCLUDE" | "REVIEW";
export const HUMAN_DECISIONS: HumanDecision[] = ["INCLUDE", "UNCERTAIN", "EXCLUDE"];

const INCLUDE_WORDS = ["include", "included", "keep", "kept", "yes", "y", "1", "i", "in", "true"];
const EXCLUDE_WORDS = ["exclude", "excluded", "no", "n", "0", "e", "out", "false"];
const UNCERTAIN_WORDS = [
  "uncertain",
  "unsure",
  "unclear",
  "not sure",
  "undecided",
  "maybe",
  "borderline",
  "discuss",
  "u",
  "?",
];

/** A person's decision as written in a sheet, or null when it is none of the three. */
export function parseHumanDecision(value: string | undefined): HumanDecision | null {
  const v = (value ?? "").trim().toLowerCase();
  if (INCLUDE_WORDS.includes(v)) return "INCLUDE";
  if (EXCLUDE_WORDS.includes(v)) return "EXCLUDE";
  if (UNCERTAIN_WORDS.includes(v)) return "UNCERTAIN";
  return null;
}

/** Whether a paper goes on to the full text: unless it is excluded, in doubt too. */
export const personPassesOn = (decision: HumanDecision) => decision !== "EXCLUDE";
export const toolPassesOn = (verdict: ToolVerdict) => verdict !== "EXCLUDE";

const DOI_NAMES = ["doi"];
const TITLE_NAMES = ["title", "document title", "paper title", "titel"];
const DECISION_NAMES = [
  "decision",
  "final decision",
  "human decision",
  "reference decision",
  "screening decision",
  "verdict",
  "include",
  "entscheidung",
];

// "Reason (Marc's label)" is a reason column too, so these match by their beginning
const REASON_NAMES = ["reason", "exclusion reason", "begründung", "grund"];
const NOTE_NAMES = ["note", "comment", "remark", "notiz", "kommentar"];

export interface ReferenceColumns {
  doi: number;
  title: number;
  decision: number;
  /** Optional: why the person decided so */
  reason: number;
  note: number;
}

/** Finds the columns by their header; -1 for a column that is missing. */
export function findReferenceColumns(header: string[]): ReferenceColumns | { error: string } {
  const names = header.map((h) => h.trim().toLowerCase());
  const find = (options: string[]) => names.findIndex((n) => options.includes(n));
  const startsWith = (options: string[]) =>
    names.findIndex((n) => options.some((o) => n.startsWith(o)));
  const columns = {
    doi: find(DOI_NAMES),
    title: find(TITLE_NAMES),
    decision: find(DECISION_NAMES),
    reason: startsWith(REASON_NAMES),
    note: startsWith(NOTE_NAMES),
  };
  if (columns.decision < 0) {
    return { error: 'The file has no decision column. Name it "Decision" (include or exclude).' };
  }
  if (columns.doi < 0 && columns.title < 0) {
    return { error: 'The file has no "DOI" or "Title" column to find the papers by.' };
  }
  return columns;
}

export interface MatchablePaper {
  id: string;
  doi: string | null;
  title: string;
}

export interface ReferenceMatch {
  matched: { sourceId: string; decision: HumanDecision; reason?: string; note?: string }[];
  /** Rows whose paper is not in the study (their title or DOI) */
  unmatched: string[];
  /** Rows whose title fits several papers and that have no DOI to tell them apart */
  ambiguous: string[];
  /** Rows with a decision that is not include, exclude or uncertain (row number, value) */
  unrecognized: { row: number; value: string }[];
  /** Rows for a paper that an earlier row already decided */
  repeated: number;
}

/** Finds each row's paper: by DOI first, then by title (accents, case, punctuation ignored). */
export function matchReferenceRows(
  rows: string[][],
  columns: ReferenceColumns,
  papers: MatchablePaper[],
): ReferenceMatch {
  const byDoi = new Map<string, string[]>();
  const byTitle = new Map<string, string[]>();
  for (const paper of papers) {
    const doi = normalizeDoi(paper.doi);
    if (doi) byDoi.set(doi, [...(byDoi.get(doi) ?? []), paper.id]);
    const title = normalizeTitle(paper.title);
    if (title) byTitle.set(title, [...(byTitle.get(title) ?? []), paper.id]);
  }

  const result: ReferenceMatch = {
    matched: [],
    unmatched: [],
    ambiguous: [],
    unrecognized: [],
    repeated: 0,
  };
  const seen = new Set<string>();

  rows.forEach((row, i) => {
    const cell = (index: number) => (index >= 0 ? (row[index] ?? "").trim() : "");
    const label = cell(columns.title) || cell(columns.doi) || `row ${i + 2}`;
    const decision = parseHumanDecision(cell(columns.decision));
    if (!decision) {
      result.unrecognized.push({ row: i + 2, value: cell(columns.decision) });
      return;
    }

    const doi = normalizeDoi(cell(columns.doi));
    let ids = doi ? byDoi.get(doi) : undefined;
    if (!ids?.length) ids = byTitle.get(normalizeTitle(cell(columns.title)));
    if (!ids?.length) {
      result.unmatched.push(label);
      return;
    }
    if (ids.length > 1) {
      result.ambiguous.push(label);
      return;
    }
    if (seen.has(ids[0])) {
      result.repeated++;
      return;
    }
    seen.add(ids[0]);
    const reason = cell(columns.reason);
    const note = cell(columns.note);
    result.matched.push({
      sourceId: ids[0],
      decision,
      ...(reason && { reason }),
      ...(note && { note }),
    });
  });
  return result;
}

export interface Rate {
  count: number;
  total: number;
  value: number;
  /** 95% Wilson interval */
  low: number;
  high: number;
}

/**
 * A reason written in a sheet: the criterion it names, when it starts with the label of
 * one ("I2 no symbolic part"), and all of its words as a note.
 */
export function readReason(
  row: { reason?: string; note?: string },
  labels: string[],
): { reason: string | null; note: string | null } {
  const words = row.reason?.trim() ?? "";
  const label =
    labels.find(
      (l) => words.toLowerCase().startsWith(l.toLowerCase()) && !/\w/.test(words.charAt(l.length)),
    ) ?? null;
  const rest = label && words.length === label.length ? "" : words;
  return {
    reason: label,
    note: [rest, row.note?.trim()].filter(Boolean).join("; ").slice(0, 2000) || null,
  };
}

/** A share with its 95% Wilson interval, which stays sensible near 0% and 100%. */
export function wilson(count: number, total: number, z = 1.96): Rate | null {
  if (total <= 0) return null;
  const p = count / total;
  const denominator = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denominator;
  return {
    count,
    total,
    value: p,
    low: Math.max(0, centre - half),
    high: Math.min(1, centre + half),
  };
}

export interface Kappa {
  value: number;
  /** 95% interval from the large-sample standard error */
  low: number;
  high: number;
}

/**
 * Cohen's kappa for two raters and two categories, from the four cells of their
 * table: both yes, a yes only, b yes only, both no.
 */
export function cohensKappa(
  bothYes: number,
  firstOnly: number,
  secondOnly: number,
  bothNo: number,
): Kappa | null {
  const n = bothYes + firstOnly + secondOnly + bothNo;
  if (n === 0) return null;
  const observed = (bothYes + bothNo) / n;
  const firstYes = (bothYes + firstOnly) / n;
  const secondYes = (bothYes + secondOnly) / n;
  const expected = firstYes * secondYes + (1 - firstYes) * (1 - secondYes);
  if (expected >= 1) return null;
  const value = (observed - expected) / (1 - expected);
  const se = Math.sqrt((observed * (1 - observed)) / (n * (1 - expected) ** 2));
  return { value, low: Math.max(-1, value - 1.96 * se), high: Math.min(1, value + 1.96 * se) };
}

export interface EvaluationPair {
  human: HumanDecision;
  tool: ToolVerdict | null;
}

export interface ScreeningEvaluation {
  /** Papers with both a person's decision and a verdict of the tool */
  compared: number;
  /** Papers with a person's decision that the tool has not screened */
  notScreened: number;
  /** Rows: the person's decision; columns: the tool's verdict */
  table: Record<HumanDecision, Record<ToolVerdict, number>>;
  /** Of the papers the person passed on, the share the tool passed on (kept or to review) */
  recall: Rate | null;
  /** Of the papers the person excluded, the share the tool passed on anyway */
  passedOnOfExcluded: Rate | null;
  /** Of the papers the tool passed on, the share the person passed on */
  precision: Rate | null;
  /** Of all papers compared, the share the tool excluded: reading it saves */
  excludedByTool: Rate | null;
  /** Agreement on passed on (kept or to review) against excluded */
  agreement: Rate | null;
  kappa: Kappa | null;
}

export function evaluateScreening(pairs: EvaluationPair[]): ScreeningEvaluation {
  const table: ScreeningEvaluation["table"] = {
    INCLUDE: { INCLUDE: 0, REVIEW: 0, EXCLUDE: 0 },
    UNCERTAIN: { INCLUDE: 0, REVIEW: 0, EXCLUDE: 0 },
    EXCLUDE: { INCLUDE: 0, REVIEW: 0, EXCLUDE: 0 },
  };
  let notScreened = 0;
  for (const { human, tool } of pairs) {
    if (tool) table[human][tool]++;
    else notScreened++;
  }

  const passed = (row: Record<ToolVerdict, number>) => row.INCLUDE + row.REVIEW;
  const keptPassed = passed(table.INCLUDE) + passed(table.UNCERTAIN);
  const keptMissed = table.INCLUDE.EXCLUDE + table.UNCERTAIN.EXCLUDE;
  const excludedPassed = table.EXCLUDE.INCLUDE + table.EXCLUDE.REVIEW;
  const excludedAgreed = table.EXCLUDE.EXCLUDE;
  const compared = keptPassed + keptMissed + excludedPassed + excludedAgreed;

  return {
    compared,
    notScreened,
    table,
    recall: wilson(keptPassed, keptPassed + keptMissed),
    passedOnOfExcluded: wilson(excludedPassed, excludedPassed + excludedAgreed),
    precision: wilson(keptPassed, keptPassed + excludedPassed),
    excludedByTool: wilson(keptMissed + excludedAgreed, compared),
    agreement: wilson(keptPassed + excludedAgreed, compared),
    kappa: cohensKappa(keptPassed, keptMissed, excludedPassed, excludedAgreed),
  };
}

interface StoredCriterion {
  criterion?: string;
  decision?: boolean;
  /** The full-text analysis stores whether a criterion is met as "fulfilled" */
  fulfilled?: boolean;
  undecided?: boolean;
  reasoning?: string;
}

const isMet = (c: StoredCriterion) => c.decision ?? c.fulfilled;

/**
 * The criteria that excluded a paper, from its stored analysis: inclusion criteria
 * found not met and exclusion criteria found met. Undecided ones did not exclude it.
 */
export function excludingCriteria(
  analysis: {
    inclusionCriteria?: unknown;
    exclusionCriteria?: unknown;
  } | null,
): { type: "inclusion" | "exclusion"; criterion: string; reasoning: string }[] {
  if (!analysis) return [];
  const list = (value: unknown) => (Array.isArray(value) ? (value as StoredCriterion[]) : []);
  return [
    ...list(analysis.inclusionCriteria)
      .filter((c) => isMet(c) === false && !c.undecided)
      .map((c) => ({
        type: "inclusion" as const,
        criterion: c.criterion ?? "",
        reasoning: c.reasoning ?? "",
      })),
    ...list(analysis.exclusionCriteria)
      .filter((c) => isMet(c) === true && !c.undecided)
      .map((c) => ({
        type: "exclusion" as const,
        criterion: c.criterion ?? "",
        reasoning: c.reasoning ?? "",
      })),
  ];
}
