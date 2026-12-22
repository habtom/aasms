/**
 * Two people who screened the same papers, each on their own: how far they agree, and
 * which papers go on, after the decision rules for two reviewers in Petersen, Vakkalanka
 * and Kuzniarz (2015), Table 6. Each pair of decisions has a letter:
 *
 *   A include/include, B include/uncertain, C uncertain/uncertain,
 *   D include/exclude, E uncertain/exclude, F exclude/exclude.
 */
import { cohensKappa, type HumanDecision, type Kappa } from "@/lib/evaluation";

export type PairLetter = "A" | "B" | "C" | "D" | "E" | "F";
export const PAIR_LETTERS: PairLetter[] = ["A", "B", "C", "D", "E", "F"];

export const PAIR_TEXT: Record<PairLetter, string> = {
  A: "both include",
  B: "one includes, one is uncertain",
  C: "both are uncertain",
  D: "one includes, one excludes",
  E: "one is uncertain, one excludes",
  F: "both exclude",
};

export function pairLetter(first: HumanDecision, second: HumanDecision): PairLetter {
  const count = (d: HumanDecision) => Number(first === d) + Number(second === d);
  if (count("EXCLUDE") === 2) return "F";
  if (count("EXCLUDE") === 1) return count("INCLUDE") === 1 ? "D" : "E";
  return count("INCLUDE") === 2 ? "A" : count("INCLUDE") === 1 ? "B" : "C";
}

export type RuleOutcome = "ON" | "DISCUSS" | "OUT";
export type RuleId = "inclusive" | "discuss";

/** What happens to each pair. A consensus the two reach on a paper always goes first. */
export const DECISION_RULES: Record<
  RuleId,
  { label: string; text: string; outcome: Record<PairLetter, RuleOutcome> }
> = {
  inclusive: {
    label: "Most inclusive",
    text:
      "A to E go on to the full text; only what both exclude is out. Loses the fewest " +
      "relevant papers and costs the most reading.",
    outcome: { A: "ON", B: "ON", C: "ON", D: "ON", E: "ON", F: "OUT" },
  },
  discuss: {
    label: "Discuss disagreements",
    text:
      "A to C go on; D and E, where one excludes what the other does not, are discussed " +
      "until the two agree; F is out.",
    outcome: { A: "ON", B: "ON", C: "ON", D: "DISCUSS", E: "DISCUSS", F: "OUT" },
  },
};

export const isRuleId = (value: unknown): value is RuleId =>
  typeof value === "string" && value in DECISION_RULES;

/** Cohen's kappa for two raters and any number of categories, from their table. */
export function kappaOfTable(table: number[][]): Kappa | null {
  const n = table.flat().reduce((sum, x) => sum + x, 0);
  if (n === 0) return null;
  const rows = table.map((row) => row.reduce((sum, x) => sum + x, 0) / n);
  const columns = table[0].map((_, j) => table.reduce((sum, row) => sum + row[j], 0) / n);
  const observed = table.reduce((sum, row, i) => sum + row[i], 0) / n;
  const expected = rows.reduce((sum, r, i) => sum + r * columns[i], 0);
  if (expected >= 1) return null;
  const value = (observed - expected) / (1 - expected);
  const se = Math.sqrt((observed * (1 - observed)) / (n * (1 - expected) ** 2));
  return { value, low: Math.max(-1, value - 1.96 * se), high: Math.min(1, value + 1.96 * se) };
}

/** Kappa with two decimals; one that rounds to zero is 0.00, never -0.00. */
export const kappaFigure = (value: number): string =>
  (Math.abs(value) < 0.005 ? 0 : value).toFixed(2);

/** The usual words for a kappa (Landis and Koch 1977), for the figure as it is shown. */
export function kappaWord(exact: number): string {
  const value = Number(kappaFigure(exact));
  if (value < 0) return "less than chance";
  if (value <= 0.2) return "slight";
  if (value <= 0.4) return "fair";
  if (value <= 0.6) return "moderate";
  if (value <= 0.8) return "substantial";
  return "almost perfect";
}

const ORDER: HumanDecision[] = ["INCLUDE", "UNCERTAIN", "EXCLUDE"];

export interface PaperPair {
  sourceId: string;
  first: HumanDecision;
  second: HumanDecision;
  /** What the two agreed on after talking about the paper */
  consensus: HumanDecision | null;
}

export interface Agreement {
  papers: number;
  /** Rows: the first person; columns: the second; both include, uncertain, exclude */
  table: number[][];
  pairs: Record<PairLetter, number>;
  /** The same answer of three */
  same: number;
  /** On include, uncertain or exclude */
  kappa: Kappa | null;
  /** On going on (included or uncertain) or excluded */
  kappaPassedOn: Kappa | null;
}

export function agreementOf(papers: PaperPair[]): Agreement {
  const table = ORDER.map(() => ORDER.map(() => 0));
  const pairs = Object.fromEntries(PAIR_LETTERS.map((l) => [l, 0])) as Agreement["pairs"];
  for (const { first, second } of papers) {
    table[ORDER.indexOf(first)][ORDER.indexOf(second)]++;
    pairs[pairLetter(first, second)]++;
  }
  const on = (i: number) => i < 2;
  const sum = (rowOn: boolean, columnOn: boolean) =>
    table.reduce(
      (total, row, i) =>
        total + row.reduce((t, x, j) => t + (on(i) === rowOn && on(j) === columnOn ? x : 0), 0),
      0,
    );
  return {
    papers: papers.length,
    table,
    pairs,
    same: table[0][0] + table[1][1] + table[2][2],
    kappa: kappaOfTable(table),
    kappaPassedOn: cohensKappa(
      sum(true, true),
      sum(true, false),
      sum(false, true),
      sum(false, false),
    ),
  };
}

/** What a rule makes of a paper: a consensus settles it, else the pair's letter does. */
export function ruleOutcome(rule: RuleId, paper: PaperPair): RuleOutcome {
  if (paper.consensus) return paper.consensus === "EXCLUDE" ? "OUT" : "ON";
  return DECISION_RULES[rule].outcome[pairLetter(paper.first, paper.second)];
}

export function applyRule(
  rule: RuleId,
  papers: PaperPair[],
): { on: string[]; out: string[]; discuss: string[] } {
  const result = { on: [] as string[], out: [] as string[], discuss: [] as string[] };
  for (const paper of papers) {
    const outcome = ruleOutcome(rule, paper);
    result[outcome === "ON" ? "on" : outcome === "OUT" ? "out" : "discuss"].push(paper.sourceId);
  }
  return result;
}

/** The rater name under which two reviewers' joint decisions are kept. */
export const CONSENSUS = "Consensus";

/**
 * One kappa for a question with several answers at once: every category is a yes or no
 * question of its own, and the observed and expected agreement of all of them are averaged
 * before kappa is worked out (pooled kappa, De Vries et al. 2008). `tables` holds, for each
 * category, [[both, only first], [only second, neither]].
 */
export function pooledKappa(tables: [[number, number], [number, number]][]): number | null {
  let observed = 0;
  let expected = 0;
  let used = 0;
  for (const [[both, first], [second, neither]] of tables) {
    const n = both + first + second + neither;
    if (n === 0) continue;
    used++;
    observed += (both + neither) / n;
    expected +=
      ((both + first) * (both + second) + (second + neither) * (first + neither)) / (n * n);
  }
  if (used === 0) return null;
  observed /= used;
  expected /= used;
  return expected >= 1 ? null : (observed - expected) / (1 - expected);
}
