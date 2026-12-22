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

/** Whether what was asked for does not exist, rather than could not be had */
export const isMissing = (error: unknown): boolean =>
  error instanceof RequestError && error.status === 404;

/** An error in words for a person. */
export const saidBy = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : "Something went wrong";

/** A request; one that never gets an answer says so, instead of the browser's "Failed to fetch". */
async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new RequestError(
      "The app does not answer. Check that it is still running, then reload the page.",
      0,
      {},
    );
  }
}

async function answer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const said = [body?.error, body?.message, body?.detail].find((s) => s && typeof s === "string");
    // What a field lacks, where the server looked at the fields
    const [first] = Array.isArray(body?.details) ? body.details : [];
    const which = first?.message
      ? `: ${[first.path?.join("."), first.message].join(" ").trim()}`
      : "";
    throw new RequestError(
      (said ?? `The server answered ${response.status}`) + which,
      response.status,
      body,
    );
  }
  return body as T;
}

export const getJson = async <T>(url: string): Promise<T> => answer<T>(await request(url));

/** For the routes that put what was asked for under `data`. */
export const getData = async <T>(url: string): Promise<T> => (await getJson<{ data: T }>(url)).data;

export async function sendJson<T = unknown>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: unknown,
): Promise<T> {
  return answer<T>(
    await request(url, {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    }),
  );
}

/** Sends files with their fields. */
export const sendForm = async <T>(url: string, form: FormData): Promise<T> =>
  answer<T>(await request(url, { method: "POST", body: form }));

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
  const response = await request(url, init);
  if (!response.ok) await answer(response);
  const name = response.headers.get("Content-Disposition")?.match(/filename="(.+?)"/)?.[1];
  saveBlob(await response.blob(), name ?? "download");
}
