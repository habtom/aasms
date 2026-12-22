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
