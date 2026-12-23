import { authorLine } from "@/lib/author-names";
import { prisma } from "@/lib/db";
import { placeOf, type PdfPlace } from "@/lib/pdf-places";
import { publicationYear } from "@/lib/publication-year";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { readyForFullText, waitsWithoutText } from "@/lib/source-groups";
import { stepOf } from "@/lib/study-flow";
import { toCsv } from "@/lib/services/export/csv";
import { holdsNoText, problemInWords } from "@/lib/services/texts/read";
import { cameFrom } from "./find";
import { pdfRecordOf } from "./store";

/** A paper whose full text the study needs, or may need, and does not have. */
export interface MissingPdf {
  id: string;
  title: string;
  authors: string;
  year: number | null;
  venue: string | null;
  doi: string | null;
  /** Kept on title and abstract, included already, or not decided yet */
  stage: "kept" | "included" | "waiting";
  /** Where a person can get it */
  place: PdfPlace;
  /** What the search for a free copy came to; null when none was made */
  search: { at: string; reason: string; later: boolean } | null;
}

export interface PdfOverview {
  study: { title: string; status: string };
  /** Papers that passed title and abstract: the PDFs of these are needed */
  wanted: number;
  /** Those of them whose text is there, by where it came from, most first */
  there: { from: string; papers: number }[];
  /** Those that can be screened on their full text now */
  ready: number;
  /**
   * Kept papers whose stored PDF holds no text (a scan, a locked file), with the reason: no
   * model is asked about them, they wait for a copy with text or for a person
   */
  withoutText: { id: string; title: string; why: string }[];
  /** The others, then the papers that are not decided on title and abstract */
  missing: MissingPdf[];
  /** Whether a search is going on */
  running: boolean;
}

export async function pdfOverview(studyId: string): Promise<PdfOverview | null> {
  const [study, sources] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { title: true, status: true } }),
    prisma.source.findMany({
      // Web pages are stored as they are and have no PDF
      where: { studyId, type: "PDF" },
      orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        title: true,
        authors: true,
        publicationDate: true,
        venue: true,
        doi: true,
        originalUrl: true,
        status: true,
        finalDecision: true,
        needsPdf: true,
        hasPdf: true,
        storagePath: true,
        screeningVerdict: true,
        fullTextVerdict: true,
        metadataExtension: true,
        text: { select: { path: true, readAt: true, problem: true } },
        personDecisions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { fromStatus: true, toStatus: true, stage: true },
        },
      },
    }),
  ]);
  if (!study) return null;

  let wanted = 0;
  const there = new Map<string, number>();
  const missing: MissingPdf[] = [];
  for (const source of sources) {
    const step = stepOf({ ...source, person: source.personDecisions[0] ?? null });
    if (step === "outOnAbstract" || step === "outOnText") continue;
    if (step !== "waiting") wanted++;
    const from = cameFrom(source);
    if (from) {
      if (step !== "waiting") there.set(from, (there.get(from) ?? 0) + 1);
      continue;
    }
    const record = pdfRecordOf(source);
    missing.push({
      id: source.id,
      title: source.title,
      authors: authorLine(source.authors),
      year: publicationYear(source.publicationDate),
      venue: source.venue,
      doi: source.doi,
      stage: step === "included" ? "included" : step === "waiting" ? "waiting" : "kept",
      place: placeOf({ ...source, openAccessUrls: record?.openAccessUrls }),
      search:
        record?.status === "not_found"
          ? {
              at: record.attemptedAt,
              reason: record.reason ?? "No free copy found.",
              later: Boolean(record.later),
            }
          : null,
    });
  }
  const last = (paper: MissingPdf) => Number(paper.stage === "waiting");
  const papers = sources.map((s) => ({ ...s, withoutText: holdsNoText({ ...s, studyId }) }));
  return {
    study,
    wanted,
    there: [...there]
      .map(([from, papers]) => ({ from, papers }))
      .sort((a, b) => b.papers - a.papers || a.from.localeCompare(b.from)),
    ready: papers.filter(readyForFullText).length,
    withoutText: papers.filter(waitsWithoutText).map((paper) => ({
      id: paper.id,
      title: paper.title,
      why: problemInWords(paper.text!.problem!),
    })),
    missing: missing.sort((a, b) => last(a) - last(b)),
    running: liveScreeningRuns(studyId, Date.now(), "pdfs").length > 0,
  };
}

const STAGE = { kept: "kept", included: "included", waiting: "not decided yet" } as const;

/** The missing papers as a table to work through, or to hand to somebody with access. */
export const missingAsCsv = (missing: MissingPdf[]) =>
  toCsv(
    ["title", "authors", "year", "venue", "doi", "library", "link", "free", "stage", "search"],
    missing.map((p) => [
      p.title,
      p.authors,
      p.year,
      p.venue,
      p.doi,
      p.place.name,
      p.place.url,
      p.place.free ? "yes" : "",
      STAGE[p.stage],
      p.search?.reason,
    ]),
  );
