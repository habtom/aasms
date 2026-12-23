import { describe, it, expect } from "vitest";
import { needsPdfAction, pdfPlace } from "./source-pdf-actions";
import type { Source } from "@/types/source";

function makeSource(overrides: Partial<Source> = {}): Source {
  return {
    id: "s1",
    studyId: "study-1",
    type: "PDF",
    sourceCategory: "FORMAL",
    originalUrl: null,
    storagePath: null,
    title: "A paper",
    authors: [],
    publicationDate: null,
    venue: null,
    doi: null,
    abstract: null,
    keywords: [],
    status: "PENDING",
    analysis: null,
    study: null,
    hasPdf: false,
    ...overrides,
  } as Source;
}

describe("needsPdfAction", () => {
  it("offers the actions for a source without a PDF", () => {
    expect(needsPdfAction(makeSource())).toBe(true);
  });

  it("hides them once the PDF is stored", () => {
    expect(needsPdfAction(makeSource({ hasPdf: true }))).toBe(false);
  });

  it("hides them for sources screened out by decision", () => {
    expect(needsPdfAction(makeSource({ finalDecision: "EXCLUDE" }))).toBe(false);
  });

  it("hides them for sources screened out by status", () => {
    expect(needsPdfAction(makeSource({ status: "EXCLUDED" }))).toBe(false);
  });

  it("does not depend on the needsPdf flag, which misses newer sources", () => {
    expect(needsPdfAction(makeSource({ needsPdf: false }))).toBe(true);
  });
});

describe("pdfPlace", () => {
  it("is the page of the paper, or a free copy that the search found", () => {
    const source = makeSource({ doi: "10.1109/X.1" });
    expect(pdfPlace(source)).toEqual({
      name: "IEEE Xplore",
      url: "https://doi.org/10.1109/x.1",
      free: false,
    });
    const openAccessUrls = ["https://repo.example.org/1.pdf"];
    const attemptedAt = "2026-08-27T00:00:00Z";
    source.metadataExtension = {
      pdfRetrieval: { status: "not_found", openAccessUrls, attemptedAt },
    };
    expect(pdfPlace(source)).toEqual({
      name: "repo.example.org",
      url: "https://repo.example.org/1.pdf",
      free: true,
    });
  });
});
