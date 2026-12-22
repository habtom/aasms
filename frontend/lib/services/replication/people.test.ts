import { afterEach, describe, expect, it, vi } from "vitest";
import { peopleOf } from "./people";

afterEach(() => vi.unstubAllEnvs());

describe("the people of a study in published files", () => {
  it("numbers them, the same person the same way by name, iD and in what is written", () => {
    vi.stubEnv("TEAM_MEMBERS", "0000-0002-1825-0097=Ann Lee");
    const { who, inWords } = peopleOf(["Ann Lee", "Ann", "0000-0002-1825-0097", null], false);
    expect(who("Ann Lee")).toBe("Reviewer 1");
    expect(who("0000-0002-1825-0097")).toBe("Reviewer 1");
    expect(who("Ann")).toBe("Reviewer 2");
    expect(who(null)).toBeNull();
    expect(inWords("Ann Lee's rule, not Ann's. Annotated by Joann")).toBe(
      "Reviewer 1's rule, not Reviewer 2's. Annotated by Joann",
    );
    expect(inWords(null)).toBeNull();
  });

  it("leaves what names nobody, and never gives one number twice", () => {
    const { who, inWords } = peopleOf(["A", "Reviewer 1", "Marc", "Consensus"], false);
    expect(["A", "Reviewer 1", "Marc", "Consensus"].map(who)).toEqual([
      "A",
      "Reviewer 1",
      "Reviewer 2",
      "Consensus",
    ]);
    expect(inWords("A paper that Marc read")).toBe("A paper that Reviewer 2 read");
    // Somebody the study knows of only here still has no name in the file
    expect(who("Eve")).toBe("Somebody");
  });

  it("names them where that is wanted", () => {
    const { who, inWords } = peopleOf(["Marc"], true);
    expect(who("Marc")).toBe("Marc");
    expect(inWords("Marc read it")).toBe("Marc read it");
  });
});
