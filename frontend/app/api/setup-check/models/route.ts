import { NextResponse } from "next/server";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";

export const dynamic = "force-dynamic";

/**
 * One small call to each model of the screening, through the python service: whether
 * it answers, how fast, which model version answered, and the account's rate limits
 * the provider reports. Costs a fraction of a cent.
 */
export async function POST() {
  try {
    const res = await fetch(`${PYTHON_SERVICE_URL}/api/setup-check/models`, {
      method: "POST",
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `The python service could not test the models (${res.status})` },
        { status: 502 },
      );
    }
    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("Error testing the models:", error);
    return NextResponse.json({ error: "The python service did not answer" }, { status: 502 });
  }
}
