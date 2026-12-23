import { describe, expect, it } from "vitest";
import { NO_MODEL_ASKED } from "./problem";
import {
  holdsNoText,
  needsReading,
  PART_CHARS,
  problemInWords,
  splitIntoParts,
  storedAt,
  tidy,
} from "./read";

describe("a text as the search keeps it", () => {
  it("spells out ligatures and leaves out what is no text", () => {
    expect(tidy("  e\ufb03cient\u00a0work\ufb02ow\n\nin  time ")).toBe(
      "efficient workflow in time",
    );
    // Control characters, among them the two that mark what the search found
    expect(tidy("a\u0000b\u0002c\u0003d\u00ade\u200bf\ufefffg")).toBe("abcdeffg");
    expect(tidy("line one\r\nline two\ttabbed")).toBe("line one line two tabbed");
  });

  it("splits a long text where a sentence ends", () => {
    const sentence = "The planner decomposes the task. ";
    const parts = splitIntoParts(sentence.repeat(500).trim());
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= PART_CHARS && part.endsWith("task."))).toBe(true);
    expect(parts.join(" ")).toBe(sentence.repeat(500).trim());
  });

  it("splits at a space when no sentence ends, and anywhere when there is no space", () => {
    const words = splitIntoParts("word ".repeat(40).trim(), 50);
    expect(words.every((part) => part.length <= 50 && !part.startsWith(" "))).toBe(true);
    expect(words.join(" ")).toBe("word ".repeat(40).trim());
    expect(splitIntoParts("x".repeat(120), 50).map((part) => part.length)).toEqual([50, 50, 20]);
    expect(splitIntoParts("short")).toEqual(["short"]);
    expect(splitIntoParts("   ")).toEqual([]);
  });
});

describe("whether a text is still to be read", () => {
  const stored = { id: "s", studyId: "x", hasPdf: true, storagePath: "studies/x/sources/s.pdf" };
  const at = (time: string) => new Date(time);

  it("is when the stored file was never read", () => {
    expect(needsReading(stored)).toBe(true);
    expect(needsReading({ ...stored, text: null })).toBe(true);
    // Without a stored file there is nothing to read
    expect(needsReading({ ...stored, hasPdf: false, storagePath: null })).toBe(false);
    expect(needsReading({ ...stored, hasPdf: false, storagePath: "studies/x/sources/s.bib" })).toBe(
      false,
    );
  });

  it("is when another file was read: the page before its PDF came", () => {
    const text = { path: "studies/x/sources/s.html", readAt: at("2026-12-23T10:00:00Z") };
    expect(needsReading({ ...stored, text })).toBe(true);
    expect(needsReading({ ...stored, text: { ...text, path: stored.storagePath } })).toBe(false);
  });

  it("is when the file was stored after it was read, which the path does not tell", () => {
    const text = { path: stored.storagePath, readAt: at("2026-12-23T10:00:00.000Z") };
    const uploaded = (attemptedAt: string, status = "uploaded") => ({
      ...stored,
      text,
      metadataExtension: { pdfRetrieval: { status, attemptedAt } },
    });
    expect(needsReading(uploaded("2026-12-23T09:59:59.999Z"))).toBe(false);
    expect(needsReading(uploaded("2026-12-23T10:00:00.000Z"))).toBe(false);
    expect(needsReading(uploaded("2026-12-23T10:00:00.001Z"))).toBe(true);
    // A search that found nothing stored nothing
    expect(needsReading(uploaded("2026-12-23T11:00:00Z", "not_found"))).toBe(false);
    const page = {
      ...stored,
      text,
      metadataExtension: { pageText: { readAt: "2026-12-24T00:00:00Z" } },
    };
    expect(needsReading(page)).toBe(true);
  });

  it("takes the latest time a paper says, and none for what it does not say", () => {
    expect(storedAt({})).toBe(0);
    expect(storedAt({ metadataExtension: null })).toBe(0);
    expect(storedAt({ metadataExtension: { pdfRetrieval: { attemptedAt: "not a time" } } })).toBe(
      0,
    );
    expect(
      storedAt({
        metadataExtension: {
          pdfRetrieval: { status: "retrieved", attemptedAt: "2026-12-01T00:00:00Z" },
          pageText: { readAt: "2026-11-01T00:00:00Z" },
        },
      }),
    ).toBe(Date.parse("2026-12-01T00:00:00Z"));
  });

  it("says a scan in words", () => {
    expect(problemInWords("scan")).toMatch(/pages are pictures/);
    expect(problemInWords("The PDF is locked with a password.")).toBe(
      "The PDF is locked with a password.",
    );
    expect(NO_MODEL_ASKED).toMatch(/^No model is asked about a file without text/);
  });
});

describe("whether a stored file is known to hold no text", () => {
  const stored = { id: "s", studyId: "x", hasPdf: true, storagePath: "studies/x/sources/s.pdf" };
  const read = (problem: string | null, readAt = "2026-12-23T12:00:00Z") => ({
    ...stored,
    metadataExtension: {
      pdfRetrieval: { status: "uploaded", attemptedAt: "2026-12-23T10:00:00Z" },
    },
    text: { path: stored.storagePath, readAt: new Date(readAt), problem },
  });

  it("is when the file was read and nothing was found in it", () => {
    expect(holdsNoText(read("scan"))).toBe(true);
    expect(holdsNoText(read("The PDF is locked with a password."))).toBe(true);
    expect(holdsNoText(read(null))).toBe(false);
    // Never read: nothing is known of it
    expect(holdsNoText(stored)).toBe(false);
    expect(holdsNoText({ ...stored, text: null })).toBe(false);
  });

  it("is no longer once another file is stored", () => {
    // Read before the upload: what was found was found in the file before
    expect(holdsNoText(read("scan", "2026-12-23T09:00:00Z"))).toBe(false);
    expect(holdsNoText({ ...read("scan"), storagePath: "studies/x/sources/s.html" })).toBe(false);
    // And a paper without a stored file has none without text
    expect(holdsNoText({ ...read("scan"), hasPdf: false, storagePath: null })).toBe(false);
  });
});
