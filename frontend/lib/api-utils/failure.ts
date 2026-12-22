import { NextResponse } from "next/server";
import { PythonServiceError } from "./source-preparation";

/**
 * The answer to a request that failed: an error that carries a status was meant for the
 * person and is passed on; anything else is logged, and only `fallback` is said.
 */
export function failure(error: unknown, fallback: string): NextResponse {
  if (error instanceof PythonServiceError) {
    return NextResponse.json({ error: error.message }, { status: 502 });
  }
  const status = (error as { status?: unknown } | null)?.status;
  if (error instanceof Error && typeof status === "number") {
    return NextResponse.json({ error: error.message }, { status });
  }
  console.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
