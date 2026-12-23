import { prisma } from "@/lib/db";
import { liveScreeningRuns } from "@/lib/screening-runs";
import { hasText } from "@/lib/source-groups";
import { needsReading, papersOfStudy, problemInWords, type PaperOfStudy } from "./read";

/** A paper whose text the search cannot see, or sees in part, and why. */
export interface TextRemark {
  id: string;
  title: string;
  why: string;
}

export interface TextsOverview {
  /** Papers with a stored PDF or web page */
  withFile: number;
  /** Of those: their text is kept and can be searched */
  read: number;
  /** Their file was not read yet, or was stored anew since */
  toRead: number;
  /** Their file holds no text: scans, locked or damaged PDFs */
  withoutText: TextRemark[];
  /** Their file is longer than the search keeps */
  incomplete: TextRemark[];
  /** Papers without a stored file: only their record can be searched */
  withoutFile: number;
  /** The texts are being read right now */
  running: boolean;
}

/** How much of a study's texts the search can see. Null when there is no such study. */
export async function textsOverview(studyId: string): Promise<TextsOverview | null> {
  const study = await prisma.study.findUnique({ where: { id: studyId }, select: { id: true } });
  if (!study) return null;
  const papers = await papersOfStudy(studyId);
  const withFile = papers.filter(hasText);
  const current = withFile.filter((paper) => !needsReading(paper));
  const remarks = (why: (paper: PaperOfStudy) => string | null | undefined) =>
    current
      .flatMap((paper) => {
        const words = why(paper);
        return words ? [{ id: paper.id, title: paper.title, why: words }] : [];
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  const withoutText = remarks((paper) => paper.text?.problem && problemInWords(paper.text.problem));
  return {
    withFile: withFile.length,
    read: current.length - withoutText.length,
    toRead: withFile.length - current.length,
    withoutText,
    incomplete: remarks((paper) => (paper.text?.problem ? null : paper.text?.incomplete)),
    withoutFile: papers.length - withFile.length,
    running: liveScreeningRuns(studyId, Date.now(), "texts").length > 0,
  };
}
