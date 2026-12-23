import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const downloadFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/file-store", async (original) => ({
  ...(await original<typeof import("@/lib/file-store")>()),
  downloadFile,
}));

import {
  addStoredText,
  askPythonService,
  buildSourceContent,
  FileWithoutText,
  storedText,
} from "./source-preparation";

describe("addStoredText", () => {
  // In braces: what it returns is the mock, which Vitest would call again as a clean-up
  beforeEach(() => {
    downloadFile.mockReset();
  });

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

  it("tells a page without its text from a page whose text is empty", async () => {
    const page = { hasPdf: false, storagePath: "study/page.html" };
    downloadFile.mockRejectedValue(Object.assign(new Error("no such file"), { code: "ENOENT" }));
    expect(await storedText(page, "[test]")).toEqual({ pdf: null, page: null });
    const content: Record<string, unknown> = { content_excerpt: "A snippet" };
    await addStoredText(content, page, "[test]");
    expect(content.content_excerpt).toBe("A snippet");

    downloadFile.mockResolvedValue(Buffer.from(""));
    expect(await storedText(page, "[test]")).toEqual({ pdf: null, page: "" });
  });

  it("does not take a store that fails for a page without text", async () => {
    downloadFile.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:9000"));
    const page = { hasPdf: false, storagePath: "study/page.html" };
    await expect(storedText(page, "[test]")).rejects.toThrow("The stored page could not be opened");
    await expect(addStoredText({}, page, "[test]")).rejects.toThrow(/could not be opened/);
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

describe("askPythonService", () => {
  const ask = () => askPythonService("/api/classify/text", {}, null);
  const answers = (body: BodyInit, status = 200) =>
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));

  afterEach(() => vi.unstubAllGlobals());

  it("tells a provider that does not answer from a paper that cannot be read", async () => {
    // The status has been sent before the work ends, so the error is in the reply
    const usage = [{ provider: "openai", model: "terra", calls: 2 }];
    answers(
      `   ${JSON.stringify({ error: "OpenAI answers no more.", trouble: "lasting", usage })}`,
    );
    await expect(ask()).rejects.toMatchObject({
      message: "OpenAI answers no more.",
      trouble: "lasting",
      usage,
    });

    answers(JSON.stringify({ detail: "The PDF could not be read" }), 422);
    await expect(ask()).rejects.toMatchObject({
      message: "The PDF could not be read",
      trouble: null,
    });
  });

  it("knows a file without text from an error of the service", async () => {
    const said = (reason: string) =>
      answers(JSON.stringify({ detail: { code: "no_text", reason } }), 422);
    said("scan");
    const scan = await ask().catch((error) => error);
    expect(scan).toBeInstanceOf(FileWithoutText);
    expect(scan).toMatchObject({
      reason: "scan",
      message:
        "The PDF is a scan: its pages are pictures, and the tool reads only text. " +
        "No model is asked about a file without text: the paper waits for a copy with text, or for your decision.",
    });
    said("The PDF is locked with a password.");
    await expect(ask()).rejects.toMatchObject({ reason: "The PDF is locked with a password." });
    // Named for one of many papers
    expect(new FileWithoutText("The file is damaged.", "A paper").message).toMatch(
      /^"A paper": The file is damaged\. No model is asked/,
    );
    // A request that the service could not read is another matter
    answers(JSON.stringify({ detail: [{ loc: ["body", "payload"], msg: "Field required" }] }), 422);
    const other = await ask().catch((error) => error);
    expect(other).not.toBeInstanceOf(FileWithoutText);
  });

  it("counts a service that is away, or ends in the middle, as one that does not answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(ask()).rejects.toMatchObject({
      message: "The python service did not answer: fetch failed",
      trouble: "passing",
    });
    answers("   ");
    await expect(ask()).rejects.toMatchObject({ trouble: "passing" });
  });
});
