/**
 * The tool's verdict on a paper in plain sentences, built from its stored analysis:
 * which criteria kept it, excluded it or left it open, and how the models voted on
 * those criteria. Criteria are named I1, I2, ... and E1, E2, ... in their order in
 * the study, or by the label their text starts with ("IC3: ...").
 */
import { analysisVerdict } from "./screening-outcome";
import { tallyText, tallyVotes, type VoteTally } from "./votes";

export interface PlainVote {
  decision?: boolean | null;
  error?: string | null;
}

export interface PlainCriterion {
  criterion?: string;
  decision?: boolean;
  fulfilled?: boolean;
  undecided?: boolean;
  reasoning?: string | null;
  error?: string | null;
  votingDetails?: { votes?: PlainVote[] } | null;
  voting_details?: { votes?: PlainVote[] } | null;
}

export interface CriterionName {
  label: string;
  text: string;
}

// A label at the start of a criterion's text: "I1:", "IC 2 -", "(E3)", "EC4."
const LABEL = /^\s*\(?((?:IC|EC|INC|EXC|I|E)\s*-?\s*\d+)\)?\s*[:.)\-\u2013\u2014]\s*/i;

/** The label and a short form of a criterion's text. */
export function criterionName(
  text: string | undefined,
  kind: "I" | "E",
  index: number,
  max = 70,
): CriterionName {
  const raw = (text ?? "").trim();
  const match = raw.match(LABEL);
  const label = match ? match[1].replace(/[\s-]+/g, "").toUpperCase() : `${kind}${index + 1}`;
  return { label, text: shorten(match ? raw.slice(match[0].length) : raw, max) };
}

function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,;:.]+$/, "")}…`;
}

function joinAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The votes on one criterion, or null when one model decided it alone. */
function tally(c: PlainCriterion): VoteTally | null {
  const votes = (c.votingDetails ?? c.voting_details)?.votes;
  if (!votes || votes.length < 2) return null;
  return tallyVotes(votes);
}

const met = (c: PlainCriterion) => Boolean(c.decision ?? c.fulfilled);

function failedText(failed: number): string {
  return failed === 0 ? "" : `, ${failed} failed`;
}

function joinSemicolons(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join("; ")}; and ${items[items.length - 1]}`;
}

/** How the models decided a criterion: "unanimously" or "by 2 of 3 votes". */
function decidedBy(t: VoteTally, decision: boolean): { text: string; unanimous: boolean } {
  const majority = decision ? t.yes : t.no;
  const unanimous = t.failed === 0 && majority === t.total;
  return {
    unanimous,
    text: unanimous ? "unanimously" : `by ${majority} of ${t.total} votes${failedText(t.failed)}`,
  };
}

/** Why a criterion stayed undecided. */
function undecidedBecause(c: PlainCriterion): string {
  const t = tally(c);
  if (!t) {
    return c.error || c.reasoning?.startsWith("LLM error")
      ? "the model gave no usable answer"
      : "the model finds that the text leaves it open";
  }
  const valid = t.total - t.failed;
  if (valid < 2) return `only ${valid} of ${t.total} votes came back`;
  if (t.unclear === t.total) return "all models find that the text leaves it open";
  return `no answer has a majority (${tallyText(t)})`;
}

interface Named {
  c: PlainCriterion;
  name: CriterionName;
  kind: "I" | "E";
}

function named(criteria: PlainCriterion[], kind: "I" | "E"): Named[] {
  return criteria.map((c, i) => ({ c, name: criterionName(c.criterion, kind, i), kind }));
}

function quoted(n: Named): string {
  return n.name.text ? `${n.name.label} (${n.name.text})` : n.name.label;
}

function meetsAll(nInc: number, nExc: number): string {
  const inc =
    ["", "the inclusion criterion", "both inclusion criteria"][nInc] ??
    `all ${nInc} inclusion criteria`;
  const exc =
    ["", "not the exclusion criterion", "neither exclusion criterion"][nExc] ??
    `none of the ${nExc} exclusion criteria`;
  return `it meets ${joinAnd([inc, exc].filter(Boolean))}`;
}

/**
 * The verdict in plain sentences, or null when the analysis holds no results per
 * criterion (older analyses, or one still running).
 */
export function plainVerdict(
  inclusionRecommendation: boolean,
  inclusionCriteria: PlainCriterion[],
  exclusionCriteria: PlainCriterion[],
): string | null {
  if (inclusionCriteria.length === 0 && exclusionCriteria.length === 0) return null;
  const inc = named(inclusionCriteria, "I");
  const exc = named(exclusionCriteria, "E");
  const all = [...inc, ...exc];
  const verdict = analysisVerdict(inclusionRecommendation, inclusionCriteria, exclusionCriteria);
  const undecided = all.filter((n) => n.c.undecided);

  if (verdict === "include") {
    const consistent =
      undecided.length === 0 && inc.every((n) => met(n.c)) && exc.every((n) => !met(n.c));
    if (!consistent) return "The tool keeps this paper.";
    const first = `The tool keeps this paper: ${meetsAll(inc.length, exc.length)}.`;
    const split = all.flatMap((n) => {
      const t = tally(n.c);
      if (!t) return [];
      const by = decidedBy(t, met(n.c));
      return by.unanimous ? [] : [`${n.name.label} (${by.text.replace(/^by /, "")})`];
    });
    if (!all.some((n) => tally(n.c))) return first;
    if (all.length === 1) {
      return `${first} The models decided it ${decidedBy(tally(all[0].c)!, met(all[0].c)).text}.`;
    }
    return split.length === 0
      ? `${first} The models decided every criterion unanimously.`
      : `${first} The models decided every criterion unanimously except ${joinAnd(split)}.`;
  }

  if (verdict === "review") {
    const reasons = undecided.map((n) => `${quoted(n)}, where ${undecidedBecause(n.c)}`);
    const rest = all.length > undecided.length ? " The other criteria all favor keeping it." : "";
    return (
      `The tool leaves this paper to you: no criterion rules it out, but ` +
      `${undecided.length === 1 ? "one stayed undecided" : `${undecided.length} stayed undecided`}: ` +
      `${joinSemicolons(reasons)}.${rest}`
    );
  }

  // Excluded: the decided criteria that rule the paper out
  const failedInc = inc.filter((n) => !n.c.undecided && !met(n.c));
  const metExc = exc.filter((n) => !n.c.undecided && met(n.c));
  const deciding = [...failedInc, ...metExc];
  if (deciding.length === 0) return "The tool excludes this paper.";
  const reasons = [
    failedInc.length > 0 ? `it does not meet ${joinAnd(failedInc.map(quoted))}` : "",
    metExc.length > 0 ? `it meets ${joinAnd(metExc.map(quoted))}` : "",
  ].filter(Boolean);
  const sentences = [`The tool excludes this paper: ${joinAnd(reasons)}.`];

  const votes = deciding.flatMap((n) => {
    const t = tally(n.c);
    return t ? [{ n, by: decidedBy(t, met(n.c)) }] : [];
  });
  if (votes.length > 0) {
    sentences.push(
      `The models decided ${joinAnd(votes.map((v) => `${v.n.name.label} ${v.by.text}`))}.`,
    );
    if (votes.length === deciding.length && votes.every((v) => !v.by.unanimous)) {
      sentences.push(
        deciding.length === 1
          ? "So the exclusion rests on a split vote."
          : "So the exclusion rests on split votes alone.",
      );
    }
  }
  if (undecided.length > 0) {
    sentences.push(
      `${joinAnd(undecided.map((n) => n.name.label))} stayed undecided, which does not change the outcome.`,
    );
  }
  return sentences.join(" ");
}
