import { prisma } from "@/lib/db";
import { downloadFile, isMissingFile } from "@/lib/file-store";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { hasText } from "@/lib/source-groups";
import { problemInWords } from "./problem";

export { problemInWords };

/**
 * The texts of the papers, kept for the search: a PDF page by page, a stored web page in
 * parts. Reading asks no model and can be repeated: the text follows from the stored file.
 *
 * What is kept also says when a file holds no text (`problem`). The full-text screening
 * goes by that: it asks no model about such a file (`holdsNoText`), and keeps the same
 * record when it is the first to find out (`noteNoText`).
 */

/** A web page has no pages; its text is kept in parts of about this many characters */
export const PART_CHARS = 6000;
/** No row holds more: the database keeps the words of a row, and they have to fit */
export const ROW_CHARS = 50_000;
/** Rows written at a time */
const CHUNK = 200;
// A book of some thousand pages takes longer to write than the few seconds a transaction gets
const WRITING = { timeout: 120_000, maxWait: 20_000 };

export const TEXT_SELECT = {
  id: true,
  studyId: true,
  hasPdf: true,
  storagePath: true,
  metadataExtension: true,
  text: { select: { path: true, readAt: true, problem: true, characters: true } },
} as const;

export interface PaperWithFile {
  id: string;
  studyId: string;
  hasPdf: boolean;
  storagePath: string | null;
  metadataExtension?: unknown;
  text?: { path: string; readAt: Date; problem?: string | null } | null;
}

/** A paper of a study with what tells whether its text is still to be read. */
export interface PaperOfStudy extends PaperWithFile {
  title: string;
  text: { path: string; readAt: Date; problem: string | null; incomplete: string | null } | null;
}

interface PaperRow {
  id: string;
  title: string;
  hasPdf: boolean;
  storagePath: string | null;
  pdfStatus: string | null;
  pdfAt: string | null;
  pageAt: string | null;
  path: string | null;
  /** The time as a number: a time without a zone is read by every driver in its own way */
  readMs: number | null;
  problem: string | null;
  incomplete: string | null;
}

/**
 * Every paper of a study, in the order they were added. Of the further metadata of a
 * paper only the two times are read that say when its file was stored: the rest can be
 * large, and this is asked for often while texts are read.
 */
export async function papersOfStudy(studyId: string): Promise<PaperOfStudy[]> {
  const rows = await prisma.$queryRaw<PaperRow[]>`
    SELECT s."id", s."title", s."hasPdf", s."storagePath",
           s."metadataExtension"->'pdfRetrieval'->>'status' AS "pdfStatus",
           s."metadataExtension"->'pdfRetrieval'->>'attemptedAt' AS "pdfAt",
           s."metadataExtension"->'pageText'->>'readAt' AS "pageAt",
           t."path", t."problem", t."incomplete",
           (extract(epoch FROM t."readAt") * 1000)::float8 AS "readMs"
    FROM "Source" s
    LEFT JOIN "SourceText" t ON t."sourceId" = s."id"
    WHERE s."studyId" = ${studyId}
    ORDER BY s."uploadedAt", s."id"`;
  return rows.map((row) => ({
    id: row.id,
    studyId,
    title: row.title,
    hasPdf: row.hasPdf,
    storagePath: row.storagePath,
    metadataExtension: {
      pdfRetrieval: { status: row.pdfStatus, attemptedAt: row.pdfAt },
      pageText: { readAt: row.pageAt },
    },
    text:
      row.path !== null && row.readMs !== null
        ? {
            path: row.path,
            readAt: new Date(Number(row.readMs)),
            problem: row.problem,
            incomplete: row.incomplete,
          }
        : null,
  }));
}

/**
 * When the paper's file was stored, as the paper's record of it says (0 without one). A
 * PDF that replaces another keeps the path, so the path alone does not tell.
 */
export function storedAt(paper: { metadataExtension?: unknown }): number {
  const said = paper.metadataExtension as {
    pdfRetrieval?: { status?: string | null; attemptedAt?: string | null };
    pageText?: { readAt?: string | null };
  } | null;
  const times = [
    // A search that found nothing stored nothing
    said?.pdfRetrieval?.status === "not_found" ? undefined : said?.pdfRetrieval?.attemptedAt,
    said?.pageText?.readAt,
  ]
    .map((time) => (typeof time === "string" ? Date.parse(time) : NaN))
    .filter((time) => Number.isFinite(time));
  return times.length > 0 ? Math.max(...times) : 0;
}

/**
 * Whether a paper's text is still to be read: it has a stored file, and what is kept was
 * not read from it, or was read before the file was stored.
 */
export function needsReading(paper: PaperWithFile): boolean {
  if (!hasText(paper)) return false;
  const kept = paper.text;
  return !kept || kept.path !== paper.storagePath || kept.readAt.getTime() < storedAt(paper);
}

/**
 * Whether a paper's stored file is known to hold no text: it was read as it is stored now,
 * and nothing was found in it (a scan, a locked or damaged PDF, a missing file).
 */
export const holdsNoText = (paper: PaperWithFile): boolean =>
  hasText(paper) && Boolean(paper.text?.problem) && !needsReading(paper);

/** The papers of a study whose stored file is known to hold no text, by their ids. */
export async function papersWithoutText(studyId: string): Promise<Set<string>> {
  const papers = await prisma.source.findMany({
    where: { studyId, text: { problem: { not: null } } },
    select: TEXT_SELECT,
  });
  return new Set(papers.filter(holdsNoText).map((paper) => paper.id));
}

export interface ReadOutcome {
  /** "failed" says nothing about the paper: the reading itself did not work */
  status: "read" | "no_text" | "failed";
  /** For a person */
  message: string;
}

// Control characters and characters that take no room. The search marks what it found
// with two of them, so none may stand in a text
const NO_TEXT =
  /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f\u00ad\u200b-\u200d\u2060\ufeff\ufffe\uffff]/g;

/** Text as the search keeps it: ligatures as letters, one space between words. */
export function tidy(text: string): string {
  return text.normalize("NFKC").replace(NO_TEXT, "").replace(/\s+/g, " ").trim();
}

/** A text in parts that end where a sentence or a word ends, none longer than `size`. */
export function splitIntoParts(text: string, size = PART_CHARS): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > size) {
    const window = rest.slice(0, size);
    // The last end of a sentence in the second half; else the last space
    const ends = [window.lastIndexOf(". ") + 1, window.lastIndexOf(" ")];
    const end = ends.find((at) => at > size / 2) ?? size;
    parts.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

interface FileRead {
  /** The text of each page of a PDF, or of each part of a web page */
  pages: string[];
  problem: string | null;
  incomplete: string | null;
}

/** The reading did not work, which says nothing about the file. */
class ReadingFailed extends Error {}

async function pagesOfPdf(pdf: Buffer): Promise<FileRead> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), "paper.pdf");
  let response: Response;
  try {
    response = await fetch(`${PYTHON_SERVICE_URL}/api/pdf-pages`, { method: "POST", body: form });
  } catch {
    throw new ReadingFailed("The python service does not answer.");
  }
  if (response.status === 422) {
    // The file is there, but not as a PDF that can be read: that is a fact about the file
    const said = (await response.json().catch(() => ({}))) as { detail?: unknown };
    const reason = typeof said.detail === "string" ? said.detail : "The PDF cannot be read.";
    return { pages: [], problem: reason, incomplete: null };
  }
  if (!response.ok) {
    throw new ReadingFailed(`The python service answered with an error (${response.status}).`);
  }
  const read = (await response.json()) as {
    pages: string[];
    scan: boolean;
    pages_in_file: number;
    complete: boolean;
  };
  return {
    pages: read.pages,
    problem: read.scan ? "scan" : null,
    incomplete: read.complete
      ? null
      : `The file is longer than the search keeps: ${read.pages.length} of its ${read.pages_in_file} pages were read.`,
  };
}

async function stored(path: string): Promise<Buffer | null> {
  try {
    return await downloadFile(path);
  } catch (error) {
    if (isMissingFile(error)) return null;
    console.error("[texts] could not open", path, error);
    throw new ReadingFailed("The stored files cannot be opened.");
  }
}

async function readFile(paper: PaperWithFile, path: string): Promise<FileRead> {
  // Beside a stored page stands its text
  const file = await stored(paper.hasPdf ? path : path.replace(/\.html$/i, ".txt"));
  if (!file) return { pages: [], problem: "The stored file is missing.", incomplete: null };
  if (paper.hasPdf) return pagesOfPdf(file);
  const parts = splitIntoParts(tidy(file.toString("utf8")));
  const problem = parts.length === 0 ? "The stored page holds no text." : null;
  return { pages: parts, problem, incomplete: null };
}

/**
 * Reads the text of a paper from its stored file and keeps it for the search, in place of
 * what was kept before. It does not throw, so that a run over many papers goes on.
 */
export async function readTextOf(paper: PaperWithFile): Promise<ReadOutcome> {
  const path = paper.storagePath;
  if (!path || !hasText(paper)) {
    return { status: "no_text", message: "No PDF or page is stored for this paper." };
  }
  // Before the file is opened: a file stored while this reads is read again
  const began = new Date();
  let read: FileRead;
  try {
    read = await readFile(paper, path);
  } catch (error) {
    if (!(error instanceof ReadingFailed)) console.error("[texts] could not read", paper.id, error);
    const message = error instanceof ReadingFailed ? error.message : "The text could not be read.";
    return { status: "failed", message };
  }

  const rows = read.pages.flatMap((text, index) =>
    splitIntoParts(tidy(text), ROW_CHARS).map((part) => ({ page: index + 1, text: part })),
  );
  const characters = rows.reduce((sum, row) => sum + row.text.length, 0);
  const problem = read.problem ?? (rows.length === 0 ? "The file holds no text." : null);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.sourceText.deleteMany({ where: { sourceId: paper.id } });
      const kept = await tx.sourceText.create({
        data: {
          sourceId: paper.id,
          kind: paper.hasPdf ? "PDF" : "PAGE",
          path,
          pages: read.pages.length,
          characters,
          problem,
          incomplete: read.incomplete,
          readAt: began,
        },
      });
      for (let at = 0; at < rows.length; at += CHUNK) {
        await tx.sourceTextPage.createMany({
          data: rows.slice(at, at + CHUNK).map((row) => ({ textId: kept.id, ...row })),
        });
      }
    }, WRITING);
  } catch (error) {
    console.error("[texts] could not keep the text of", paper.id, error);
    return { status: "failed", message: "The text could not be written to the database." };
  }
  if (problem) return { status: "no_text", message: problemInWords(problem) };
  return { status: "read", message: read.incomplete ?? `${read.pages.length} pages read` };
}

/**
 * Keeps that a paper's stored file holds no text, as the full-text screening found when it
 * was given the file: in the record that the reading for the search writes, so that the
 * paper waits, its page says why, and the search names the file. `began` is a time before
 * the file was opened: of a file that was stored since, nothing is known.
 */
export async function noteNoText(id: string, problem: string, began: Date): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const paper = await tx.source.findUnique({ where: { id }, select: TEXT_SELECT });
    const path = paper?.storagePath;
    if (!paper || !path || !hasText(paper) || storedAt(paper) > began.getTime()) return;
    if (paper.text && paper.text.characters > 0 && !needsReading(paper)) {
      // The search has read words in this same file, further on than the screening reads, or
      // the stamp of a library: they can still be found
      await tx.sourceText.update({ where: { sourceId: id }, data: { problem } });
      return;
    }
    await tx.sourceText.deleteMany({ where: { sourceId: id } });
    await tx.sourceText.create({
      data: {
        sourceId: id,
        kind: paper.hasPdf ? "PDF" : "PAGE",
        path,
        pages: 0,
        characters: 0,
        problem,
        readAt: began,
      },
    });
  }, WRITING);
}
