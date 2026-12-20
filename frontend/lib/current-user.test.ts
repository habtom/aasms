import { describe, it, expect, afterEach, vi } from "vitest";
import { currentUser, personLabel, teamNames } from "./current-user";

const orcid = "0000-0002-1825-0097";

describe("current user", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("trusts the gate's header only on a server that sets TRUST_GATE_USER", () => {
    const headers = new Headers({ "x-forwarded-user": orcid });

    vi.stubEnv("TRUST_GATE_USER", "");
    expect(currentUser(headers)).toBeNull();

    vi.stubEnv("TRUST_GATE_USER", "true");
    expect(currentUser(headers)).toEqual({ id: orcid, name: orcid });
    expect(currentUser(new Headers())).toBeNull();
  });

  it("shows team members by name", () => {
    vi.stubEnv("TRUST_GATE_USER", "true");
    vi.stubEnv("TEAM_MEMBERS", `${orcid}=Habtom Gidey, 0000-0000-0000-0002 = Marc Peñalver`);

    expect(currentUser(new Headers({ "x-forwarded-user": orcid }))?.name).toBe("Habtom Gidey");
    expect(personLabel("0000-0000-0000-0002")).toBe("Marc Peñalver");
    expect(personLabel("0000-0003-0000-0000")).toBe("0000-0003-0000-0000");
    expect(personLabel(null)).toBeNull();
  });

  it("skips malformed entries", () => {
    expect([...teamNames("broken,=Nobody,id-only=, x = A=B ").entries()]).toEqual([["x", "A=B"]]);
  });
});
