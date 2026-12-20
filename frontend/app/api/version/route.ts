import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/current-user";
import { fetchScreeningConfig, frontendVersion, versionWarnings } from "@/lib/app-version";

/**
 * The versions both services run, the screening set-up, what to warn about, and who
 * is signed in (on a server behind the sign-in gate).
 */
export async function GET(request: NextRequest) {
  const frontend = frontendVersion();
  const screening = await fetchScreeningConfig();
  return NextResponse.json({
    frontend,
    service: screening?.version ?? null,
    screening,
    warnings: versionWarnings(frontend, screening?.version ?? null),
    user: currentUser(request.headers),
  });
}
