import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { generateStoragePath, initializeBucket, uploadFile } from "@/lib/file-store";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { storePdf } from "@/lib/services/pdfs/store";

/**
 * Web pages: the python service reads the one page at an address, and this keeps what it
 * read as the text of a source. A page that names its PDF, or an address that is a PDF,
 * gives the PDF instead.
 */

/** What the python service read at an address, or why it read nothing (`read` false). */
export interface PageAnswer {
  read: boolean;
  asked: string;
  code?: string | null;
  reason?: string | null;
  kind?: "page" | "pdf" | null;
  url?: string | null;
  title: string;
  authors: string[];
  published: string;
  site: string;
  description: string;
  doi: string;
  keywords: string[];
  language: string;
  /** Where each of these stands, in words: "title": "the tags for Google Scholar" */
  found: Record<string, string>;
  text: string;
  html: string;
  words: number;
  /** Too few words to be the text of an article */
  thin: boolean;
  /** The page is about a paper and is not the paper: its text is not the paper's */
  record_only: boolean;
  whole_page: boolean;
  pdf: { address: string; pages: number; bytes: number } | null;
  notes: string[];
}

/** An error whose words are meant for the person. */
export class PageError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

/** How the text of a page came to be stored. */
export interface PageTextRecord {
  /** The tool read the page from the server, or the Chrome extension read it in a browser */
  by: "tool" | "extension";
  url: string | null;
  readAt: string;
  words: number;
  /** No main part could be told from the rest of the page */
  wholePage?: boolean;
}

export const pageRecordOf = (source: { metadataExtension?: unknown }) =>
  (source.metadataExtension as { pageText?: PageTextRecord } | null | undefined)?.pageText ?? null;

const NO_SERVICE = "The python service does not answer, so the page could not be read.";

/** Asks the python service for the page at an address. */
export async function askForPage(url: string): Promise<PageAnswer> {
  let response: Response;
  try {
    response = await fetch(`${PYTHON_SERVICE_URL}/api/scrape-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
  } catch {
    throw new PageError(NO_SERVICE);
  }
  if (!response.ok) {
    throw new PageError(`The python service could not read the page (${response.status}).`);
  }
  return (await response.json()) as PageAnswer;
}

/** The PDF that an address holds or its page names; null when there is none to be had. */
export async function pdfOfPage(url: string): Promise<Buffer | null> {
  let response: Response;
  try {
    response = await fetch(`${PYTHON_SERVICE_URL}/api/scrape-url/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
  } catch {
    throw new PageError(NO_SERVICE);
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new PageError(`The python service could not hand out the PDF (${response.status}).`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** A date of a page as the form's date field takes it: "2023" stands for 1 January 2023. */
export function dateForForm(published: string): string {
  const parts = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(published.trim());
  return parts ? `${parts[1]}-${parts[2] ?? "01"}-${parts[3] ?? "01"}` : "";
}

/** What the form is told of a page. Its text stays on the server until the source is added. */
export function forTheForm(page: PageAnswer) {
  if (!page.read) {
    return { read: false as const, reason: page.reason ?? "The page could not be read." };
  }
  return {
    read: true as const,
    kind: page.kind ?? "page",
    url: page.url ?? page.asked,
    title: page.title,
    authors: page.authors,
    publicationDate: dateForForm(page.published),
    venue: page.site,
    abstract: page.description,
    doi: page.doi,
    keywords: page.keywords,
    found: page.found,
    words: page.words,
    thin: page.thin,
    recordOnly: page.record_only,
    wholePage: page.whole_page,
    pdf: page.pdf,
    notes: page.notes,
  };
}
export type PageForForm = ReturnType<typeof forTheForm>;

const asObject = (value: unknown): Prisma.InputJsonObject =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Prisma.InputJsonObject)
    : {};

/**
 * Keeps the text of a page as the text of a source: the page as clean HTML, to show it,
 * and its text beside it, which the full-text screening and the classification read.
 */
export async function storePage(
  source: { id: string; studyId: string; metadataExtension?: unknown },
  page: { text: string; html?: string | null },
  record: Omit<PageTextRecord, "readAt">,
): Promise<string> {
  await initializeBucket();
  const textPath = generateStoragePath(source.studyId, source.id, ".txt");
  let path = textPath;
  if (page.html) {
    path = generateStoragePath(source.studyId, source.id, ".html");
    await uploadFile(path, Buffer.from(page.html), {
      "Content-Type": "text/html",
      "Original-Filename": "snapshot.html",
    });
  }
  await uploadFile(textPath, Buffer.from(page.text), {
    "Content-Type": "text/plain",
    "Original-Filename": "content.txt",
  });
  await prisma.source.update({
    where: { id: source.id },
    data: {
      storagePath: path,
      metadataExtension: {
        ...asObject(source.metadataExtension),
        pageText: { ...record, readAt: new Date().toISOString() },
      },
    },
  });
  return path;
}

export interface TakeOutcome {
  /** What was stored: the text of the page, the PDF, or nothing */
  status: "page" | "pdf" | "none";
  /** For a person */
  message: string;
  notes: string[];
  /** What was stored, for whoever goes on to read metadata from it */
  text?: string;
  pdf?: Buffer;
  /** What the page says of itself */
  page?: PageAnswer;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * Reads the page at an address and stores what it gives as the text of the source: the
 * PDF when the address is one or the page names it, else the text of the page. A page
 * that a program may not read, or one with hardly any text, leaves the source as it was.
 */
export async function takePage(
  source: { id: string; studyId: string; metadataExtension?: unknown },
  url: string,
): Promise<TakeOutcome> {
  const page = await askForPage(url);
  if (!page.read) {
    return { status: "none", message: page.reason ?? "The page could not be read.", notes: [] };
  }
  if (page.kind === "pdf" && page.pdf) {
    const pdf = await pdfOfPage(url);
    if (pdf) {
      await storePdf(source, pdf, {
        status: "retrieved",
        provider: "own-page",
        url: page.pdf.address,
      });
      await prisma.source.update({ where: { id: source.id }, data: { type: "PDF" } });
      return {
        status: "pdf",
        message: `Its PDF was stored (${plural(page.pdf.pages, "page")}), from ${page.pdf.address}.`,
        notes: page.notes,
        pdf,
        page,
      };
    }
  }
  if (page.kind === "pdf") {
    return {
      status: "none",
      message: "The PDF at this address could not be fetched a second time. Try again.",
      notes: page.notes,
      page,
    };
  }
  if (page.thin || page.record_only || !page.text.trim()) {
    return {
      status: "none",
      message:
        page.notes[0] ??
        "A program finds no text on this page. Open it in your browser and add it with the Chrome extension.",
      notes: page.notes.slice(1),
      page,
    };
  }
  await storePage(
    source,
    { text: page.text, html: page.html },
    {
      by: "tool",
      url: page.url ?? url,
      words: page.words,
      wholePage: page.whole_page || undefined,
    },
  );
  const whole = page.whole_page
    ? " No main part could be told from the rest, so this is all the page shows."
    : "";
  return {
    status: "page",
    message: `The text of the page was stored (${plural(page.words, "word")}).${whole}`,
    notes: page.notes,
    text: page.text,
    page,
  };
}
