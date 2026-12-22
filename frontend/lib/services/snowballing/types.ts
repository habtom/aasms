/** An error meant for the person, with the status of the reply. */
export class SnowballingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** A paper as the python service describes it (POST /api/citations/look-up). */
export interface FoundRecord {
  title: string;
  authors: string[];
  year: number | null;
  publication_date: string | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
  url: string | null;
  type: string | null;
  language: string | null;
  retracted: boolean;
  cited_by: number | null;
  openalex_id: string | null;
  semantic_scholar_id: string | null;
  /** The sentences in which it is cited, or cites */
  contexts: string[];
}

export interface LookUpReply {
  references: FoundRecord[];
  citations: FoundRecord[];
  services: Record<
    string,
    {
      found: { id: string; title: string; by: string } | null;
      references: number;
      citations: number;
      error: string | null;
    }
  >;
  /** Where the lists may not be complete */
  problems: string[];
}
