/**
 * Where a person gets the PDF of a paper that the tool could not get: the page of the paper
 * in its library, which is also where the Chrome extension attaches the PDF from.
 */
import { normalizeDoi } from "@/lib/import-duplicates";

export interface PdfPlace {
  /** The library, as people call it, or the site */
  name: string;
  url: string;
  /** Free to read for everyone, as far as is known; otherwise a library may have access */
  free: boolean;
}

interface Library {
  name: string;
  /** Everything there is free to read */
  free?: boolean;
  /** Where its sites are, to tell that a link leads to it */
  host?: string;
}

const IEEE: Library = { name: "IEEE Xplore", host: "ieee.org" };
// Free to read since January 2026
const ACM: Library = { name: "ACM Digital Library", free: true, host: "acm.org" };
const WILEY: Library = { name: "Wiley Online Library", host: "wiley.com" };
const SPRINGER: Library = { name: "SpringerLink", host: "springer.com" };

/** By the first part of the DOI: the libraries this field publishes in. */
const LIBRARIES: Record<string, Library> = {
  "10.1109": IEEE,
  "10.23919": IEEE,
  "10.1145": ACM,
  // The number ACM gives to papers without a DOI, some of them of other publishers
  "10.5555": { ...ACM, free: false },
  "10.1007": SPRINGER,
  "10.1016": { name: "ScienceDirect", host: "sciencedirect.com" },
  "10.1002": WILEY,
  "10.1111": WILEY,
  "10.1049": WILEY,
  "10.1609": { name: "AAAI", free: true, host: "aaai.org" },
  "10.24963": { name: "IJCAI", free: true, host: "ijcai.org" },
  "10.18653": { name: "ACL Anthology", free: true, host: "aclanthology.org" },
  "10.1613": { name: "JAIR", free: true, host: "jair.org" },
  "10.48550": { name: "arXiv", free: true, host: "arxiv.org" },
  "10.14778": { name: "PVLDB", free: true, host: "vldb.org" },
  "10.4230": { name: "Dagstuhl", free: true, host: "dagstuhl.de" },
  "10.3390": { name: "MDPI", free: true, host: "mdpi.com" },
  "10.3389": { name: "Frontiers", free: true, host: "frontiersin.org" },
  "10.1371": { name: "PLOS", free: true, host: "plos.org" },
  "10.3233": { name: "IOS Press", host: "iospress.com" },
  "10.1080": { name: "Taylor & Francis", host: "tandfonline.com" },
  "10.1177": { name: "SAGE", host: "sagepub.com" },
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const isOn = (url: string, host?: string) =>
  Boolean(host) && (hostOf(url) === host || hostOf(url).endsWith(`.${host}`));

const siteName = (url: string) =>
  Object.values(LIBRARIES).find((l) => isOn(url, l.host))?.name ?? hostOf(url);

/** The page of a paper by its DOI. The numbers of ACM are unknown to doi.org. */
function pageOf(doi: string): string {
  const path = doi.split("/").map(encodeURIComponent).join("/");
  return doi.startsWith("10.5555/") ? `https://dl.acm.org/doi/${path}` : `https://doi.org/${path}`;
}

export interface PlacedPaper {
  title: string;
  doi: string | null;
  originalUrl: string | null;
  /** Free copies that the search found but could not download */
  openAccessUrls?: string[];
}

export function placeOf(paper: PlacedPaper): PdfPlace {
  const doi = normalizeDoi(paper.doi);
  const library = doi ? LIBRARIES[doi.split("/")[0]] : undefined;
  const open = paper.openAccessUrls?.[0];
  if (doi && (!open || isOn(open, library?.host))) {
    // The page of the paper rather than the file: it says what this is, and leads to the file
    return {
      name: library?.name ?? "The publisher",
      url: pageOf(doi),
      free: Boolean(open || library?.free),
    };
  }
  if (open) return { name: siteName(open), url: open, free: true };
  const own = paper.originalUrl;
  if (own && /^https?:\/\//.test(own)) {
    // Exports of IEEE name the PDF, which opens only after a sign-in
    const number = isOn(own, "ieee.org") && own.match(/arnumber=(\d+)/)?.[1];
    const url = number ? `https://ieeexplore.ieee.org/document/${number}` : own;
    return { name: siteName(url), url, free: false };
  }
  return {
    name: "Google Scholar",
    url: `https://scholar.google.com/scholar?q=${encodeURIComponent(`"${paper.title}"`)}`,
    free: false,
  };
}
