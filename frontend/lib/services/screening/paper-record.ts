/**
 * One paper as the screening saw it, with every criterion, how it was decided and the votes
 * behind it: of one run on title and abstract, or of the paper's latest screening, on its
 * full text where that has been screened.
 */
import { prisma } from "@/lib/db";
import { criterionName, plainVerdict } from "@/lib/plain-verdict";
import { voteAnswer, type VoteAnswer } from "@/lib/votes";
import type { CompactResult } from "@/lib/stability";

export interface RecordVote {
  provider: string;
  model: string | null;
  answer: VoteAnswer;
  confidence: number;
  quote: string | null;
  quoteFound: boolean | null;
  reasoning: string | null;
  error: string | null;
}

export interface RecordCriterion {
  type: "inclusion" | "exclusion";
  label: string;
  text: string;
  /** met, not met, or null while it is open */
  met: boolean | null;
  votes: RecordVote[];
  /** With one model there are no votes, only its reasoning */
  reasoning: string | null;
}

export interface PaperRecord {
  id: string;
  title: string;
  abstract: string | null;
  venue: string | null;
  year: number | null;
  doi: string | null;
  url: string | null;
  keywords: string[];
  hasPdf: boolean;
  /** The verdict and votes are those of the full-text screening */
  onFullText: boolean;
  verdict: "INCLUDE" | "EXCLUDE" | "REVIEW" | null;
  /** The verdict in plain sentences */
  sentence: string | null;
  criteria: RecordCriterion[];
}

interface AnalysisCriterion {
  criterion?: string;
  decision?: boolean;
  fulfilled?: boolean;
  undecided?: boolean;
  reasoning?: string;
}

export async function paperRecord(
  studyId: string,
  sourceId: string,
  runId: string | null = null,
): Promise<PaperRecord | null> {
  const source = await prisma.source.findFirst({
    where: { id: sourceId, studyId },
    select: {
      id: true,
      title: true,
      abstract: true,
      venue: true,
      publicationDate: true,
      doi: true,
      originalUrl: true,
      keywords: true,
      hasPdf: true,
      storagePath: true,
      screeningVerdict: true,
      fullTextVerdict: true,
      analysis: {
        select: {
          inclusionCriteria: true,
          exclusionCriteria: true,
          votes: {
            where: runId ? { stage: "SCREENING", runId } : { superseded: false },
            orderBy: [{ criterionType: "asc" }, { criterionIndex: "asc" }, { provider: "asc" }],
          },
        },
      },
      runResults: runId ? { where: { runId }, select: { verdict: true, result: true } } : undefined,
    },
  });
  if (!source) return null;

  const onFullText = !runId && source.fullTextVerdict !== null;
  const votes = (source.analysis?.votes ?? []).filter(
    (v) => v.stage === (onFullText ? "FULL_TEXT" : "SCREENING"),
  );
  const ofRun = runId ? source.runResults?.[0] : undefined;
  const compact = (ofRun?.result ?? null) as CompactResult | null;
  const verdict =
    (runId ? ofRun?.verdict : onFullText ? source.fullTextVerdict : source.screeningVerdict) ??
    null;

  const criteria: RecordCriterion[] = (["inclusion", "exclusion"] as const).flatMap((type) => {
    const stored = ((type === "inclusion"
      ? source.analysis?.inclusionCriteria
      : source.analysis?.exclusionCriteria) ?? []) as AnalysisCriterion[];
    const cast = votes.filter((v) => v.criterionType.toLowerCase() === type);
    const count = Math.max(
      runId ? 0 : stored.length,
      ...cast.map((v) => v.criterionIndex + 1),
      compact?.[type].length ?? 0,
    );
    return Array.from({ length: count }, (_, i) => {
      const own = cast.filter((v) => v.criterionIndex === i);
      const text = own[0]?.criterionText ?? stored[i]?.criterion ?? "";
      const met = compact
        ? (compact[type][i]?.met ?? null)
        : stored[i]?.undecided
          ? null
          : Boolean(stored[i]?.decision ?? stored[i]?.fulfilled);
      return {
        type,
        label: criterionName(text, type === "inclusion" ? "I" : "E", i).label,
        text,
        met,
        votes: own.map((v) => ({
          provider: v.provider,
          model: v.model,
          answer: voteAnswer(v),
          confidence: v.confidence,
          quote: v.quote,
          quoteFound: v.quoteFound,
          reasoning: v.reasoning,
          error: v.error,
        })),
        reasoning: own.length === 0 && !runId ? (stored[i]?.reasoning ?? null) : null,
      };
    });
  });

  const plain = (type: "inclusion" | "exclusion") =>
    criteria
      .filter((c) => c.type === type)
      .map((c) => ({
        criterion: c.text,
        decision: c.met === true,
        undecided: c.met === null,
        reasoning: c.reasoning,
        votingDetails:
          c.votes.length > 0
            ? {
                votes: c.votes.map((v) => ({
                  decision: v.answer === "yes" ? true : v.answer === "no" ? false : null,
                  error: v.error,
                })),
              }
            : null,
      }));

  return {
    id: source.id,
    title: source.title,
    abstract: source.abstract,
    venue: source.venue,
    year: source.publicationDate?.getUTCFullYear() ?? null,
    doi: source.doi,
    url: source.originalUrl,
    keywords: source.keywords,
    hasPdf: source.hasPdf && Boolean(source.storagePath),
    onFullText,
    verdict,
    sentence: verdict
      ? plainVerdict(verdict === "INCLUDE", plain("inclusion"), plain("exclusion"))
      : null,
    criteria,
  };
}
