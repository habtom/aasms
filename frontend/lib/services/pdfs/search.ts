import { randomUUID } from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { requestStop, reserveRun } from "@/lib/screening-runs";
import { workInBackground } from "@/lib/services/screening/background-run";
import type { StoppedRun } from "@/lib/services/screening/run-record";
import { FIND_SELECT, findAndStorePdf } from "./find";
import { pdfOverview } from "./overview";
import { PdfError } from "./store";

export const searchSchema = z.object({
  /** Only among these papers, for example those of one import */
  sourceIds: z.array(z.string()).optional(),
  /** Also for papers that are not decided on title and abstract */
  waiting: z.boolean().default(false),
  /** Also for papers that no service had when it was asked before */
  again: z.boolean().default(false),
});
export type PdfSearch = z.input<typeof searchSchema>;

// Papers looked for at the same time. The python service keeps to the pace each site allows
const CONCURRENCY = 3;
/** After so many searches in a row that did not work, the next would not either */
const GIVE_UP_AFTER = 5;

// Kept on globalThis so that every route of the server sees it, and only until a restart
const store = globalThis as typeof globalThis & { __aasmsStoppedSearch?: Map<string, StoppedRun> };
const stopped = () => (store.__aasmsStoppedSearch ??= new Map<string, StoppedRun>());

/** The last search of a study, if it gave up. The next one starts afresh. */
export function stoppedSearch(studyId: string): StoppedRun[] {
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

/**
 * Looks for free copies of the papers whose PDF is missing. It goes on in the server; what
 * comes of each paper is noted with it.
 */
export async function startPdfSearch(
  studyId: string,
  input: PdfSearch,
): Promise<{ papers: number; done: Promise<unknown> }> {
  const { sourceIds, waiting, again } = searchSchema.parse(input);
  const release = reserveRun(studyId, "pdfs");
  if (!release) throw new PdfError("A search for PDFs of this study is running already.", 409);
  try {
    const overview = await pdfOverview(studyId);
    if (!overview) throw new PdfError("Study not found", 404);
    const among = sourceIds && new Set(sourceIds);
    const papers = overview.missing.filter(
      (p) =>
        (!among || among.has(p.id)) &&
        (waiting || p.stage !== "waiting") &&
        (again || !p.search || p.search.later),
    );
    if (papers.length === 0) return { papers: 0, done: Promise.resolve() };
    if (!(await serviceAnswers())) throw new PdfError("The python service does not answer.", 502);

    const runId = randomUUID();
    stopped().delete(studyId);
    let failed = 0;
    let problem = "";
    const done = workInBackground({
      runId,
      studyId,
      kind: "pdfs",
      items: papers,
      idOf: (paper) => paper.id,
      concurrency: CONCURRENCY,
      handle: async ({ id }) => {
        // As it is now: somebody may have uploaded the PDF in the meantime
        const source = await prisma.source.findUnique({ where: { id }, select: FIND_SELECT });
        if (!source) return;
        const { status, message } = await findAndStorePdf(source);
        failed = status === "failed" ? failed + 1 : 0;
        if (failed < GIVE_UP_AFTER) return;
        problem = message;
        requestStop(studyId, runId);
      },
    }).then((handled) => {
      if (!problem) return;
      const judged = handled - failed;
      const run = { id: runId, kind: "pdfs", problem, judged, total: papers.length } as const;
      stopped().set(studyId, run);
    });
    return { papers: papers.length, done };
  } finally {
    release();
  }
}
