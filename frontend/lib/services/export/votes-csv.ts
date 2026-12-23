import type { AnalysisStage } from "@prisma/client";
import { voteAnswer } from "@/lib/votes";
import { toCsv, type CsvCell } from "./csv";

/** A paper with its stored votes, as the export query returns it. */
export interface PaperVotes {
  id: string;
  title: string;
  doi: string | null;
  publicationDate: Date | null;
  status: string;
  finalDecision: string | null;
  screeningVerdict: string | null;
  /** The latest status a person set, if any. */
  personDecisions: { toStatus: string; createdAt: Date; decidedBy?: string | null }[];
  /** The check of the screening's exclusions, if the paper was drawn for it. */
  auditDraw: { kind: string } | null;
  auditDecision: string | null;
  auditDecidedAt: Date | null;
  auditDecidedBy?: string | null;
  auditNote: string | null;
  importBatch: { fileName: string } | null;
  analysis: {
    votes: {
      stage: AnalysisStage;
      criterionType: string;
      criterionIndex: number;
      criterionText: string;
      provider: string;
      model: string | null;
      /** true: yes; false: no; null: unclear, or failed (then error says why) */
      decision: boolean | null;
      confidence: number;
      quote?: string | null;
      quoteFound?: boolean | null;
      reasoning: string | null;
      error: string | null;
      createdAt: Date;
      /** The screening run that cast the vote (null for votes from before runs were kept) */
      runId?: string | null;
      /** A later run of the same stage voted again on the paper */
      superseded?: boolean;
      /** The model version the provider says answered */
      served?: string | null;
      /** The reply as the model wrote it */
      reply?: string | null;
    }[];
  } | null;
}

export const VOTES_CSV_HEADER = [
  "source_id",
  "title",
  "doi",
  "year",
  "import_file",
  "status",
  "final_decision",
  "screening_verdict",
  "person_decision",
  "person_decided_at",
  "person_decided_by",
  "audit_draw",
  "audit_decision",
  "audit_decided_at",
  "audit_decided_by",
  "audit_note",
  "stage",
  "criterion_type",
  "criterion_number",
  "criterion",
  "provider",
  "model",
  "vote",
  "confidence",
  "error",
  "quote",
  "quote_found",
  "reasoning",
  "voted_at",
  "run_id",
  "superseded",
  "answered_by",
  "reply",
];

/**
 * One row per vote, so that agreement between models and with human screeners can
 * be computed from the file. vote is "yes" (criterion met), "no", "unclear" (the text
 * leaves it open) or "failed". quote holds the words of the paper the vote rests on;
 * quote_found is "no" when these words are not in the text the model was given.
 * reply is the reply as the model wrote it, which the other vote columns were read from
 * (empty for votes from before replies were kept); answered_by is the model version the
 * provider named in its answer, which can be more exact than model.
 * screening_verdict is what the title and abstract screening decided; person_decision
 * is the latest status a person set on the paper. The *_by columns hold the ORCID
 * iD of the person, on a server with sign-in. The audit columns record the check
 * of the screening's exclusions: audit_draw is SAMPLE (the random share) or FULL (all
 * of an import, after a hit), audit_decision is EXCLUDE (the exclusion was right) or
 * INCLUDE (the paper should have been kept).
 * A paper without any vote still gets one row with the vote columns empty, so the
 * file lists every paper of the study, including those the screening never reached.
 */
export function votesCsv(papers: PaperVotes[]): string {
  const rows: CsvCell[][] = [];

  for (const paper of papers) {
    const lastPersonDecision = paper.personDecisions[0];
    const paperCells: CsvCell[] = [
      paper.id,
      paper.title,
      paper.doi,
      paper.publicationDate ? paper.publicationDate.getUTCFullYear() : null,
      paper.importBatch?.fileName,
      paper.status,
      paper.finalDecision,
      paper.screeningVerdict,
      lastPersonDecision?.toStatus,
      lastPersonDecision?.createdAt.toISOString(),
      lastPersonDecision?.decidedBy,
      paper.auditDraw?.kind,
      paper.auditDecision,
      paper.auditDecidedAt?.toISOString(),
      paper.auditDecidedBy,
      paper.auditNote,
    ];
    const votes = paper.analysis?.votes ?? [];

    if (votes.length === 0) {
      rows.push([...paperCells, ...Array(VOTES_CSV_HEADER.length - paperCells.length).fill(null)]);
      continue;
    }

    for (const vote of votes) {
      rows.push([
        ...paperCells,
        vote.stage,
        vote.criterionType,
        vote.criterionIndex + 1,
        vote.criterionText,
        vote.provider,
        vote.model,
        voteAnswer(vote),
        vote.error ? null : vote.confidence,
        vote.error,
        vote.quote,
        vote.quoteFound === null || vote.quoteFound === undefined
          ? null
          : vote.quoteFound
            ? "yes"
            : "no",
        vote.reasoning,
        vote.createdAt.toISOString(),
        vote.runId,
        vote.superseded ? "yes" : "no",
        vote.served,
        vote.reply,
      ]);
    }
  }

  return toCsv(VOTES_CSV_HEADER, rows);
}
