import { prisma } from "@/lib/db";
import { publicationYear } from "@/lib/publication-year";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import { hasText } from "@/lib/source-groups";
import { pageRecordOf } from "@/lib/services/pages/read";
import { pdfRecordOf, storePdf, withPdfRecord } from "./store";

/** What the search needs to know of a paper. */
export const FIND_SELECT = {
  id: true,
  studyId: true,
  title: true,
  authors: true,
  doi: true,
  originalUrl: true,
  storagePath: true,
  hasPdf: true,
  publicationDate: true,
  metadataExtension: true,
} as const;

export interface PaperToFind {
  id: string;
  studyId: string;
  title: string;
  authors: string[];
  doi: string | null;
  originalUrl: string | null;
  storagePath: string | null;
  hasPdf: boolean;
  publicationDate: Date | null;
  metadataExtension?: unknown;
}

export interface FindOutcome {
  /** "failed" says nothing about the paper: the search itself did not work */
  status: "found" | "none" | "failed";
  /** For a person */
  message: string;
}

/** What people call the services of the python service's search. */
const PROVIDERS: Record<string, string> = {
  arxiv: "arXiv",
  unpaywall: "Unpaywall",
  openalex: "OpenAlex",
  "semantic-scholar": "Semantic Scholar",
  elsevier: "Elsevier",
  "own-page": "the paper's own page",
  // From before December 2026
  "arxiv-id": "arXiv",
  "arxiv-search": "arXiv",
  "landing-page": "the publisher's page",
  ieee: "IEEE Xplore",
  acm: "ACM DL",
};
export const providerName = (provider: string) => PROVIDERS[provider] ?? provider;

/** Where the stored text of a paper came from; null when there is none. */
export function cameFrom(source: {
  hasPdf: boolean;
  storagePath: string | null;
  metadataExtension?: unknown;
}): string | null {
  if (!hasText(source)) return null;
  if (!source.hasPdf) {
    const by = pageRecordOf(source)?.by;
    if (by === "tool") return "Web page, read by the tool";
    return by === "extension" ? "Web page, read in a browser" : "Web page";
  }
  const record = pdfRecordOf(source);
  return record?.status === "retrieved" ? providerName(record.provider ?? "") : "Uploaded";
}

/**
 * Looks for a free copy of a paper and stores it, or notes why there is none. It never
 * throws, so that a run over many papers goes on.
 */
export async function findAndStorePdf(paper: PaperToFind): Promise<FindOutcome> {
  if (paper.hasPdf && paper.storagePath) {
    return { status: "found", message: "Its PDF is there already" };
  }
  let response: Response;
  try {
    response = await fetch(`${PYTHON_SERVICE_URL}/api/retrieve-pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        doi: paper.doi,
        title: paper.title,
        authors: paper.authors,
        year: publicationYear(paper.publicationDate),
        url: paper.originalUrl,
      }),
    });
  } catch {
    return { status: "failed", message: "The python service does not answer." };
  }
  try {
    // Most papers are not free, so this is the usual outcome and no failure
    if (response.status === 404) {
      const said = (await response.json().catch(() => ({}))) as {
        reason?: string;
        providers_tried?: string[];
        open_access_urls?: string[];
        later?: boolean;
      };
      const reason = said.reason || "No free copy found.";
      await prisma.source.update({
        where: { id: paper.id },
        data: {
          metadataExtension: withPdfRecord(paper.metadataExtension, {
            status: "not_found",
            reason,
            ...(said.providers_tried?.length && { providersTried: said.providers_tried }),
            ...(said.open_access_urls?.length && { openAccessUrls: said.open_access_urls }),
            ...(said.later && { later: true }),
          }),
        },
      });
      return { status: "none", message: reason };
    }
    if (!response.ok) {
      const said = await response.text().catch(() => "");
      return {
        status: "failed",
        message: `The search failed (${response.status}): ${said.slice(0, 200)}`,
      };
    }

    const content = Buffer.from(await response.arrayBuffer());
    if (content.length === 0) return { status: "failed", message: "The search sent an empty file" };
    const provider = response.headers.get("x-pdf-provider") || "unknown";
    const url = response.headers.get("x-pdf-source-url");
    const license = response.headers.get("x-pdf-license");
    await storePdf(paper, content, {
      status: "retrieved",
      provider,
      ...(url && { url }),
      ...(license && { license }),
    });
    return {
      status: "found",
      message: `From ${providerName(provider)}${license ? ` (${license})` : ""}`,
    };
  } catch (error) {
    console.error("[pdfs] the search failed", paper.id, error);
    const why = error instanceof Error ? error.message : "unknown error";
    return { status: "failed", message: `The search did not work: ${why}` };
  }
}
