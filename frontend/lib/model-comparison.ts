/**
 * Each model on its own: what the screening would have decided with the votes of that model
 * alone, against the same person's decisions. It shows what the majority is worth, and which
 * model leads it astray. No model is asked again: the votes are on record.
 */
import {
  evaluateScreening,
  type HumanDecision,
  type ScreeningEvaluation,
  type ToolVerdict,
} from "@/lib/evaluation";
import type { CompactCriterion, CompactResult, CompactVote } from "@/lib/stability";

export interface ModelAlone {
  provider: string;
  model: string;
  /** The verdicts that its votes alone would have given, against the person */
  evaluation: ScreeningEvaluation;
  /** Its votes, one for each paper and criterion */
  votes: number;
  unclear: number;
  failed: number;
  /** Criteria decided by the vote that the model answered with yes or no ... */
  compared: number;
  /** ... and of these, the ones it answered the other way */
  against: number;
}

const keyOf = (vote: CompactVote) => `${vote.provider}|${vote.model ?? ""}`;

/**
 * The rule of the screening, with one model's answers: excluded when a criterion rules the
 * paper out, kept when all favour it, otherwise left for a person. Null when the model cast
 * no vote on the paper.
 */
function verdictAlone(result: CompactResult, key: string): ToolVerdict | null {
  const answers = (criteria: CompactCriterion[]) =>
    criteria.map((c) => c.votes.find((vote) => keyOf(vote) === key));
  const inclusion = answers(result.inclusion);
  const exclusion = answers(result.exclusion);
  const all = [...inclusion, ...exclusion];
  if (all.every((vote) => !vote)) return null;
  if (inclusion.some((v) => v?.decision === false) || exclusion.some((v) => v?.decision === true)) {
    return "EXCLUDE";
  }
  return all.some((vote) => typeof vote?.decision !== "boolean") ? "REVIEW" : "INCLUDE";
}

/** One entry per model that voted; none when a single model screened, as it was alone. */
export function compareModels(
  papers: { human: HumanDecision; result: CompactResult | null }[],
): ModelAlone[] {
  const models = new Map<string, Omit<ModelAlone, "evaluation">>();
  for (const { result } of papers) {
    for (const criterion of [...(result?.inclusion ?? []), ...(result?.exclusion ?? [])]) {
      for (const vote of criterion.votes) {
        const key = keyOf(vote);
        const model = models.get(key) ?? {
          provider: vote.provider,
          model: vote.model ?? vote.provider,
          votes: 0,
          unclear: 0,
          failed: 0,
          compared: 0,
          against: 0,
        };
        models.set(key, model);
        model.votes++;
        if (vote.unclear) model.unclear++;
        else if (vote.decision === null) model.failed++;
        else if (criterion.met !== null) {
          model.compared++;
          if (vote.decision !== criterion.met) model.against++;
        }
      }
    }
  }
  if (models.size < 2) return [];
  return [...models].map(([key, model]) => ({
    ...model,
    evaluation: evaluateScreening(
      papers.flatMap(({ human, result }) => {
        const tool = result && verdictAlone(result, key);
        return tool ? [{ human, tool }] : [];
      }),
    ),
  }));
}
