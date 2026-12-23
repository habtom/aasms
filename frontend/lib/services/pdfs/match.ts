import { prisma } from "@/lib/db";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { papersWithoutText } from "@/lib/services/texts/read";
import { isExcluded } from "@/lib/source-groups";
import { PdfError } from "./store";

/** Which paper a PDF is, as the python service reads it from its first pages. */
interface MatchReply {
  paper_id: string | null;
  by: "doi" | "title" | "similar" | "file" | null;
  sure: boolean;
  note: string | null;
  heading: string | null;
  pages: number;
  has_text: boolean;
}

export interface PdfMatch {
  /** Null when it looks like none of the study's papers */
  paper: {
    id: string;
    title: string;
    hasPdf: boolean;
    /** The PDF it has is known to hold no text: a copy with text is what the paper waits for */
    withoutText: boolean;
    excluded: boolean;
  } | null;
  by: MatchReply["by"];
  /** False when a person should look first */
  sure: boolean;
  note: string | null;
  /** What stands largest on its first page */
  heading: string | null;
}

interface KnownPaper {
  id: string;
  title: string;
  doi: string | null;
}

/** A Blob with its name: the File class differs between runtimes. */
async function ask(file: Blob, name: string, papers: KnownPaper[]): Promise<MatchReply> {
  const form = new FormData();
  form.append("file", file, name);
  // As a file, since a field of a form may not be as large
  const list = papers.map(({ id, title, doi }) => ({ id, title, doi }));
  form.append("papers", new Blob([JSON.stringify(list)], { type: "application/json" }), "papers");
  let response: Response;
  try {
    response = await fetch(`${PYTHON_SERVICE_URL}/api/match-pdf`, { method: "POST", body: form });
  } catch {
    throw new PdfError("The python service does not answer.", 502);
  }
  const body = await response.json().catch(() => null);
  if (response.ok && body) return body as MatchReply;
  const said = typeof body?.detail === "string" ? body.detail : "The PDF could not be read.";
  throw new PdfError(said, response.status === 400 ? 400 : 502);
}

/** The paper of the study that a PDF is, by its DOI or its title. No model is asked. */
export async function matchPdf(studyId: string, file: Blob, name: string): Promise<PdfMatch> {
  const papers = await prisma.source.findMany({
    where: { studyId },
    select: { id: true, title: true, doi: true, hasPdf: true, status: true, finalDecision: true },
  });
  const reply = await ask(file, name, papers);
  const paper = papers.find((p) => p.id === reply.paper_id);
  const withoutText = Boolean(paper?.hasPdf) && (await papersWithoutText(studyId)).has(paper!.id);
  return {
    paper: paper
      ? {
          id: paper.id,
          title: paper.title,
          hasPdf: paper.hasPdf,
          withoutText,
          excluded: isExcluded(paper),
        }
      : null,
    by: reply.by,
    sure: reply.sure,
    note: reply.note,
    heading: reply.heading,
  };
}

/**
 * Why a PDF does not look like the paper it is meant for, or null when it does or when
 * nothing can be told: a scan has no text. A file that cannot be opened is refused.
 */
export async function doubtAbout(
  file: Blob,
  name: string,
  paper: KnownPaper,
): Promise<string | null> {
  let reply: MatchReply;
  try {
    reply = await ask(file, name, [paper]);
  } catch (error) {
    if (error instanceof PdfError && error.status === 400) throw error;
    // Not knowing is no reason to refuse it
    console.warn("[pdfs] could not check which paper a PDF is", paper.id, error);
    return null;
  }
  if (!reply.has_text || (reply.paper_id && reply.by !== "file")) return null;
  return (
    "This PDF does not look like the paper: neither its title nor its DOI is on the first pages" +
    (reply.heading ? `, which read “${reply.heading.slice(0, 120)}”.` : ".")
  );
}
