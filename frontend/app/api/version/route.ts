import { NextResponse } from "next/server";
import { fetchScreeningConfig, frontendVersion, versionWarnings } from "@/lib/app-version";

/** The versions both services run, the screening set-up, and what to warn about. */
export async function GET() {
  const frontend = frontendVersion();
  const screening = await fetchScreeningConfig();
  return NextResponse.json({
    frontend,
    service: screening?.version ?? null,
    screening,
    warnings: versionWarnings(frontend, screening?.version ?? null),
  });
}
