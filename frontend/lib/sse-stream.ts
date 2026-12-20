/**
 * Read a `text/event-stream` response and hand each `data:` payload to a callback.
 *
 * Our batch endpoints emit one JSON object per SSE event; malformed events are
 * skipped rather than aborting the stream.
 */
export async function readSseEvents<T>(
  response: Response,
  onEvent: (event: T) => void,
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Response body is not readable");

  const decoder = new TextDecoder();
  let buffer = "";

  const flush = (chunk: string) => {
    for (const line of chunk.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      try {
        onEvent(JSON.parse(line.substring(6)) as T);
      } catch (error) {
        console.error("Failed to parse SSE event:", error);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";
    events.forEach(flush);
  }

  if (buffer.trim()) flush(buffer);
}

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
