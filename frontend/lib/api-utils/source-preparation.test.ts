import { beforeEach, describe, expect, it, vi } from "vitest";

const downloadFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/file-store", () => ({ downloadFile }));

import { addStoredText, buildSourceContent } from "./source-preparation";

describe("addStoredText", () => {
  beforeEach(() => downloadFile.mockReset());

  it("hands over the PDF, whose text the python service reads", async () => {
    const pdf = Buffer.from("%PDF-1.4");
    downloadFile.mockResolvedValue(pdf);
    const content: Record<string, unknown> = {};
    const source = { hasPdf: true, storagePath: "study/paper.pdf" };
    expect(await addStoredText(content, source, "[test]")).toBe(pdf);
    expect(content).toEqual({});
  });

  it("puts the text of a stored web page into the content", async () => {
    downloadFile.mockResolvedValue(Buffer.from("The text of the page"));
    const content: Record<string, unknown> = {};
    const source = { hasPdf: false, storagePath: "study/page.html" };
    expect(await addStoredText(content, source, "[test]")).toBeNull();
    // Next to the page as it looked, its plain text is stored
    expect(downloadFile).toHaveBeenCalledWith("study/page.txt");
    expect(content.content_excerpt).toBe("The text of the page");
  });

  it("does without a text that is not there", async () => {
    const content: Record<string, unknown> = {};
    const source = { hasPdf: false, storagePath: null };
    expect(await addStoredText(content, source, "[test]")).toBeNull();
    expect(downloadFile).not.toHaveBeenCalled();
  });
});

describe("buildSourceContent", () => {
  it("prefers the metadata a person chose, and brings the authors' keywords", () => {
    const source = {
      title: "As imported",
      authors: ["A"],
      abstract: "Abstract",
      venue: null,
      doi: null,
      keywords: ["planning"],
    };
    expect(buildSourceContent(source, { title: "As corrected" })).toMatchObject({
      title: "As corrected",
      abstract: "Abstract",
      keywords: ["planning"],
    });
  });
});
