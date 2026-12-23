import { describe, it, expect } from "vitest";
import { readNdjsonLines } from "./ndjson";

function byteReader(chunks: Uint8Array[]): ReadableStreamDefaultReader<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    },
  }).getReader();
}

async function collectLines(chunks: Uint8Array[]): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of readNdjsonLines(byteReader(chunks))) lines.push(line);
  return lines;
}

const encode = (text: string) => new TextEncoder().encode(text);

describe("readNdjsonLines", () => {
  it("joins a line that arrives split across chunks", async () => {
    const lines = await collectLines([
      encode('{"type":"progress","result":{"reasoning":"long te'),
      encode('xt"}}\n{"type":"started"}\n'),
    ]);

    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { type: "progress", result: { reasoning: "long text" } },
      { type: "started" },
    ]);
  });

  it("keeps a character whose bytes are split across chunks", async () => {
    const bytes = encode('{"title":"Évaluation"}\n');
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of "É"

    const lines = await collectLines([bytes.slice(0, cut), bytes.slice(cut)]);

    expect(JSON.parse(lines[0])).toEqual({ title: "Évaluation" });
  });

  it("yields a last line without a closing newline and skips blank lines", async () => {
    const lines = await collectLines([encode('{"a":1}\n\n  \n{"b":2}')]);

    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });
});
