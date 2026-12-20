import type { AnalysisStage } from "@prisma/client";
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
  personDecisions: { toStatus: string; createdAt: Date }[];
  importBatch: { fileName: string } | null;
  analysis: {
    votes: {
      stage: AnalysisStage;
      criterionType: string;
      criterionIndex: number;
      criterionText: string;
      provider: string;
      model: string | null;
      decision: boolean;
      confidence: number;
      reasoning: string | null;
      error: string | null;
      createdAt: Date;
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
  "stage",
  "criterion_type",
  "criterion_number",
  "criterion",
  "provider",
  "model",
  "vote",
  "confidence",
  "error",
  "reasoning",
  "voted_at",
];

/**
 * One row per vote, so that agreement between models and with human screeners can
 * be computed from the file. vote is "yes" (criterion met), "no", or "failed".
 * screening_verdict is what the title and abstract screening decided; person_decision
 * is the latest status a person set on the paper.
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
        vote.error ? "failed" : vote.decision ? "yes" : "no",
        vote.error ? null : vote.confidence,
        vote.error,
        vote.reasoning,
        vote.createdAt.toISOString(),
      ]);
    }
  }

  return toCsv(VOTES_CSV_HEADER, rows);
}
