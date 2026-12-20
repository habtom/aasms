/**
 * The person behind a request, as the sign-in gate in front of a team server reports
 * it (oauth2-proxy with ORCID passes the ORCID iD in X-Forwarded-User). The header is
 * trusted only when TRUST_GATE_USER is "true", which a server sets when the app can be
 * reached through the gate alone; elsewhere nobody is signed in and decisions carry
 * no name.
 */

export interface CurrentUser {
  /** The ORCID iD */
  id: string;
  /** The name from TEAM_MEMBERS, or the ORCID iD when it has none */
  name: string;
}

/** TEAM_MEMBERS="0000-0002-1825-0097=Habtom Gidey,0000-0000-0000-0002=Marc Peñalver" */
export function teamNames(raw = process.env.TEAM_MEMBERS ?? ""): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of raw.split(",")) {
    const [id, ...rest] = entry.split("=");
    const name = rest.join("=").trim();
    if (id?.trim() && name) names.set(id.trim(), name);
  }
  return names;
}

/** How to show a stored ORCID iD: the team member's name when known. */
export function personLabel(id: string | null | undefined): string | null {
  if (!id) return null;
  return teamNames().get(id) ?? id;
}

export function currentUser(headers: Headers): CurrentUser | null {
  if (process.env.TRUST_GATE_USER !== "true") return null;
  const id =
    headers.get("x-forwarded-user")?.trim() || headers.get("x-forwarded-email")?.trim() || "";
  if (!id) return null;
  return { id, name: personLabel(id) ?? id };
}
