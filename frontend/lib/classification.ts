/**
 * The words the app uses for what a classification found on a facet of a paper, shared by
 * the paper's page, the classification page and the exports.
 */
import type { ClassificationOutcome, ReadingDepth } from "@prisma/client";

export type { ClassificationOutcome, ReadingDepth };

export const OUTCOME_WORDS: Record<ClassificationOutcome, string> = {
  ASSIGNED: "assigned",
  NONE_FITS: "no category fits",
  NOT_APPLICABLE: "not applicable",
  UNCLEAR: "unclear",
  FAILED: "no answer",
};

/** Why a person should look at a result. */
export const REVIEW_WORDS: Record<string, string> = {
  unclear: "The text leaves it open",
  none_fits: "No category fits",
  failed: "No usable answer from the models",
  models_disagree: "The models disagree",
  quote_not_found: "The quoted words are not in the paper",
  no_quote: "The answer rests on no words of the paper",
  low_confidence: "The model was not sure",
  required: "Said not to apply, though every paper should have a value",
  not_in_scheme: "The record's value fits no category",
};

export const BASIS_WORDS: Record<ReadingDepth, string> = {
  METADATA: "taken from the record",
  ABSTRACT: "from title and abstract",
  INTRODUCTION: "after reading introduction and conclusion",
  FULL_TEXT: "after reading the full text",
};

/** How deep a run reads; the values the python service knows. */
export const DEPTHS = [
  {
    id: "adaptive",
    label: "As deep as needed",
    text:
      "Title and abstract first. Only for facets that stay open: introduction and conclusion, " +
      "then the full text. This is how Petersen et al. (2008) read.",
  },
  { id: "abstract", label: "Title and abstract", text: "The fastest and cheapest." },
  { id: "full", label: "Full text", text: "Every paper in full, where its PDF is stored." },
] as const;
export type DepthId = (typeof DEPTHS)[number]["id"];

export interface CheckableResult {
  review: string | null;
  isManual: boolean;
  checkedAt: Date | string | null;
}

/** Whether a result still waits for a person. */
export const needsCheck = (r: CheckableResult) =>
  r.review !== null && !r.isManual && r.checkedAt === null;

/** One model's answer to a facet, as stored with the result. */
export interface ModelAnswer {
  model: string;
  outcome: ClassificationOutcome;
  categoryIds: string[];
  keywords: string[];
  quote: string;
  quoteFound: boolean | null;
  reasoning: string;
  suggestion: string;
  confidence: number;
  error: string | null;
}

/** One of the six conditions behind a research type. */
export interface ConditionAnswer {
  key: string;
  question: string;
  answer: "yes" | "no" | "unclear";
  quote?: string;
  quoteFound?: boolean | null;
  reasoning?: string;
  models?: { model: string; answer: string }[];
}

/** What the tool had said on a facet before a person set it. */
export interface ToolAnswer {
  outcome: ClassificationOutcome;
  categoryIds: string[];
  quote: string | null;
  quoteFound: boolean | null;
  reasoning: string | null;
  suggestion: string | null;
  confidence: number | null;
  review: string | null;
}

export interface ResultDetails {
  answers?: ModelAnswer[];
  conditions?: ConditionAnswer[];
  /** The conditions as a person answered them */
  personConditions?: Partial<Record<string, boolean | null>>;
  tool?: ToolAnswer;
}
