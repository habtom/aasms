import { randomUUID } from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { requestStop, reserveRun } from "@/lib/screening-runs";
import { workInBackground } from "@/lib/services/screening/background-run";
import type { StoppedRun } from "@/lib/services/screening/run-record";
import { hasText } from "@/lib/source-groups";
import { needsReading, papersOfStudy, readTextOf, TEXT_SELECT, type PaperWithFile } from "./read";

/** An error whose words are meant for the person. */
export class TextsError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export const readingSchema = z.object({
  /** Also the files that gave no text when they were read before */
  again: z.boolean().default(false),
});
export type Reading = z.input<typeof readingSchema>;

// Papers read at the same time: the python service reads one PDF after the other anyway
const CONCURRENCY = 2;
/** After so many readings in a row that did not work, the next would not either */
const GIVE_UP_AFTER = 5;

// Kept on globalThis so that every route of the server sees it, and only until a restart
const store = globalThis as typeof globalThis & { __aasmsStoppedTexts?: Map<string, StoppedRun> };
const stopped = () => (store.__aasmsStoppedTexts ??= new Map<string, StoppedRun>());

/** The last reading of a study's texts, if it gave up. The next one starts afresh. */
export function stoppedReading(studyId: string): StoppedRun[] {
  const run = stopped().get(studyId);
  return run ? [run] : [];
}

async function serviceAnswers(): Promise<boolean> {
  try {
    return (await fetch(`${PYTHON_SERVICE_URL}/health`)).ok;
  } catch {
    return false;
  }
}

/** Whether a reading would take the paper: its file is not read, or gave no text and is tried again. */
const isDue = (paper: PaperWithFile, again: boolean) =>
  needsReading(paper) || (again && hasText(paper) && Boolean(paper.text?.problem));

/**
 * Reads the texts that are not read yet, in the server. No model is asked: it costs
 * nothing, and what a file gives is the same every time.
 */
export async function startReadingTexts(
  studyId: string,
  input: Reading = {},
): Promise<{ papers: number; done: Promise<unknown> }> {
  const { again } = readingSchema.parse(input);
  const release = reserveRun(studyId, "texts");
  if (!release) throw new TextsError("The texts of this study are being read already.", 409);
  try {
    const study = await prisma.study.findUnique({ where: { id: studyId }, select: { id: true } });
    if (!study) throw new TextsError("Study not found", 404);
    const papers = (await papersOfStudy(studyId)).filter((paper) => isDue(paper, again));
    if (papers.length === 0) return { papers: 0, done: Promise.resolve() };
    // Only PDFs need the python service; the text of a web page is stored beside it
    if (papers.some((paper) => paper.hasPdf) && !(await serviceAnswers())) {
      throw new TextsError("The python service does not answer.", 502);
    }

    const runId = randomUUID();
    stopped().delete(studyId);
    let failed = 0;
    let problem = "";
    const done = workInBackground({
      runId,
      studyId,
      kind: "texts",
      items: papers,
      idOf: (paper) => paper.id,
      concurrency: CONCURRENCY,
      handle: async ({ id }) => {
        // As it is now: the file may have been replaced, or read, in the meantime
        const paper = await prisma.source.findUnique({ where: { id }, select: TEXT_SELECT });
        if (!paper || !isDue(paper, again)) return;
        const { status, message } = await readTextOf(paper);
        failed = status === "failed" ? failed + 1 : 0;
        if (failed < GIVE_UP_AFTER) return;
        problem = message;
        requestStop(studyId, runId);
      },
    }).then((handled) => {
      if (!problem) return;
      const judged = handled - failed;
      stopped().set(studyId, { id: runId, kind: "texts", problem, judged, total: papers.length });
    });
    return { papers: papers.length, done };
  } finally {
    release();
  }
}
