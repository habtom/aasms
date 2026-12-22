/** Requests from the browser to the app's own API, with the server's words when one fails. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The rest of the answer, for example how many papers a change would concern */
    readonly details: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function answer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const said = typeof body?.error === "string" ? body.error : null;
    throw new RequestError(said ?? `The server answered ${response.status}`, response.status, body);
  }
  return body as T;
}

export const getJson = async <T>(url: string): Promise<T> => answer<T>(await fetch(url));

export async function sendJson<T = unknown>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
): Promise<T> {
  return answer<T>(
    await fetch(url, {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    }),
  );
}

/** Hands a file to the browser to save. */
export function saveBlob(blob: Blob, filename: string) {
  const link = document.createElement("a");
  link.download = filename;
  link.href = URL.createObjectURL(blob);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Saves the file a request answers with, under the name the server gives it. */
export async function saveFile(url: string, init?: RequestInit): Promise<void> {
  const response = await fetch(url, init);
  if (!response.ok) await answer(response);
  const name = response.headers.get("Content-Disposition")?.match(/filename="(.+?)"/)?.[1];
  saveBlob(await response.blob(), name ?? "download");
}
