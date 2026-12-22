import { NextResponse } from "next/server";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";

export const dynamic = "force-dynamic";

/** One small, free call to OpenAlex and Semantic Scholar each: whether they answer. */
export async function POST() {
  try {
    const res = await fetch(`${PYTHON_SERVICE_URL}/api/citations/check`, {
      method: "POST",
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `The python service could not test them (${res.status})` },
        { status: 502 },
      );
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Error testing the citation indexes:", error);
    return NextResponse.json({ error: "The python service did not answer" }, { status: 502 });
  }
}
