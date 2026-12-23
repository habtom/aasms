// ============ Multi-LLM Voting Types ============

export interface VoteDetail {
  provider: string;
  /** Model the provider was asked to use, e.g. "claude-haiku-4-5-20251001" */
  model?: string | null;
  /** The model version the provider says answered, where it says so */
  served?: string | null;
  /** true: yes; false: no; null: unclear, or the vote failed (then error says why) */
  decision: boolean | null;
  confidence: number;
  reasoning?: string | null;
  error?: string | null;
  /** The words of the paper the vote rests on, and whether they are in its text */
  quote?: string | null;
  quoteFound?: boolean | null;
}

export interface VotingDetails {
  votes: VoteDetail[];
  agreementRatio: number;
  voteCount: number;
  totalVoters: number;
}

export interface VotingSummary {
  totalProviders: number;
  providersUsed: string[];
  overallAgreementRatio: number;
  totalCriteriaEvaluated: number;
  unanimousDecisions: number;
  splitDecisions: number;
  /** Criteria the votes did not settle (unclear, no majority, or too few valid votes). */
  undecidedCriteria?: number;
  /** Single votes that failed. */
  failedVotes?: number;
  /** Single votes that answered "unclear". */
  unclearVotes?: number;
  /** Single votes whose quote is not in the paper's text. */
  quotesNotFound?: number;
}

// ============ Criterion Evaluation (from LLM) ============

export interface CriterionEval {
  criterion: string;
  fulfilled?: boolean;
  decision?: boolean;
  reasoning?: string;
  confidence?: number;
  /** True when nothing is settled: unclear, no majority, or too few valid votes. */
  undecided?: boolean;
  error?: string | null;
  /** With one model, the words its answer rests on */
  quote?: string | null;
  quoteFound?: boolean | null;
  votingDetails?: VotingDetails | null;
}

// ============ Analysis Data ============

export interface AnalysisData {
  inclusionRecommendation: boolean;
  inclusionReasoning: string;
  exclusionReasoning: string;
  confidenceScore: number;
  relevanceScore?: number;
  qualityNotes?: string;
  inclusionCriteria?: CriterionEval[];
  exclusionCriteria?: CriterionEval[];
  // Voting fields
  votingEnabled?: boolean;
  votingSummary?: VotingSummary | null;
}
