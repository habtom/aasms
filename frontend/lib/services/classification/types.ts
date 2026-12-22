import type { ClassificationOutcome, ReadingDepth } from "@prisma/client";
import type { ConditionAnswer, ModelAnswer } from "@/lib/classification";

/** One facet's result as the python service answers it (POST /api/classify/...). */
export interface ServiceResult {
  facetId: string;
  facetName: string;
  outcome: ClassificationOutcome;
  categoryIds: string[];
  keywords: { keyword: string; quote: string; quoteFound: boolean | null; models: string[] }[];
  quote: string;
  quoteFound: boolean | null;
  reasoning: string;
  suggestion: string;
  confidence: number;
  basis: ReadingDepth;
  /** Why a person should look at it; null when nothing speaks against it */
  review: string | null;
  models: string[];
  answers: ModelAnswer[];
  conditions: ConditionAnswer[];
}

export class ClassificationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
