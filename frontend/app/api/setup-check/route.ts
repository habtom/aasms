import { NextRequest, NextResponse } from "next/server";
import { runSetupCheck } from "@/lib/setup-check";

export const dynamic = "force-dynamic";

/** Whether the installation works and is set up as a study needs (see lib/setup-check.ts). */
export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(await runSetupCheck(request.headers));
  } catch (error) {
    console.error("Error running the setup check:", error);
    return NextResponse.json({ error: "Failed to run the setup check" }, { status: 500 });
  }
}
