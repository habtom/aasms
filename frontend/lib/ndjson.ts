/**
 * Yield the complete lines of a newline-delimited JSON (NDJSON) stream.
 *
 * A network chunk can end in the middle of a line, and a screening result with its
 * per-criterion votes and reasons easily runs to several kilobytes. Splitting each
 * chunk on its own would cut such a line in two, both halves would fail to parse,
 * and the result would be lost. This keeps the unfinished part until the rest arrives.
 */
export async function* readNdjsonLines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) yield line;
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) yield buffer;
}
