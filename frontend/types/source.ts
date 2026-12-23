/**
 * Metadata extracted from various sources (extension, PDF parsing, user edits).
 * Uses an index signature for flexibility since different extractors may
 * produce additional fields beyond the common ones.
 */
export interface SourceMetadata {
  title?: string;
  authors?: string[];
  abstract?: string;
  venue?: string;
  doi?: string;
  publicationDate?: string;
  keywords?: string[];
  content_excerpt?: string;
  year?: number | string;
  pdf_link?: string;
  database_specific?: Record<string, unknown>;
  pdfRetrieval?: PdfRetrievalRecord;
  [key: string]: unknown;
}

/** What is known of a paper's PDF: where it came from, or why it is not there. */
export interface PdfRetrievalRecord {
  status: "retrieved" | "uploaded" | "not_found";
  provider?: string;
  /** Where it was downloaded from */
  url?: string;
  license?: string;
  /** Why there is none, in words for a person */
  reason?: string;
  providersTried?: string[];
  /** Free copies that only a person can get */
  openAccessUrls?: string[];
  /** A service gave no answer, so that it is worth asking again */
  later?: boolean;
  attemptedAt: string;
}

/**
 * Lightweight analysis summary included when fetching sources.
 * The full analysis (with classifications, votes, etc.) is fetched separately.
 */
export interface SourceAnalysisSummary {
  id: string;
  sourceId: string;
  inclusionRecommendation: boolean;
  inclusionReasoning: string;
  exclusionReasoning: string;
  confidenceScore: number;
  relevanceScore?: number | null;
  qualityNotes?: string | null;
  classificationBasis?: string | null;
  votingEnabled: boolean;
  votingSummary?: Record<string, unknown> | null;
  inclusionCriteria?: unknown[];
  exclusionCriteria?: unknown[];
  updatedAt: string;
}

/**
 * Minimal study info included on source responses.
 */
export interface SourceStudySummary {
  id: string;
  title: string;
  status: string;
  [key: string]: unknown;
}

export interface Source {
  id: string;
  studyId: string;
  type: string;
  sourceCategory: string;
  originalUrl: string | null;
  storagePath: string | null;
  title: string;
  authors: string[];
  publicationDate: string | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
  keywords: string[];
  status: string;
  analysis: SourceAnalysisSummary | null;
  study: SourceStudySummary | null;
  metadataExtension?: SourceMetadata;
  metadataParsed?: SourceMetadata;
  metadataChosen?: SourceMetadata;
  metadataChosenSource?: string | null;
  bibtex?: string | null;
  hasPdf?: boolean;
  needsPdf?: boolean;
  /**
   * Its stored file was read and holds no text (a scan, a locked PDF): no model is asked
   * about it, and the paper waits for a copy with text or for a person. In the lists.
   */
  withoutText?: boolean;
  /**
   * What the search in the texts keeps of the stored PDF or page, once it was read; with
   * `problem` there is no text in the file: a scan, a locked PDF. Only on a paper's own page.
   */
  text?: { pages: number; problem: string | null; incomplete: string | null } | null;
  sourceOrigin?: string | null;
  sourceOrigins?: string[];
  finalDecision?: string | null;
  /** What the title and abstract screening decided: INCLUDE, EXCLUDE or REVIEW. */
  screeningVerdict?: string | null;
  /** Status changes made by people, latest first. */
  personDecisions?: {
    toStatus: string;
    fromStatus: string | null;
    createdAt: string;
    decidedBy?: string | null;
    decidedByName?: string | null;
  }[];
  // The check of the screening's exclusions
  auditDrawId?: string | null;
  auditDecision?: string | null;
  auditDecidedAt?: string | null;
  auditNote?: string | null;
  auditDecidedBy?: string | null;
  auditDecidedByName?: string | null;
  auditDraw?: { kind: string; createdAt: string } | null;
  decisionRationale?: string | null;
  importBatchId?: string | null;
  allowMetadataOnlyClassification?: boolean;
}
