import { describe, expect, it } from "vitest";
import { authorLine, authorsInText, bibliographyName, familyName } from "./author-names";

describe("author names", () => {
  it("puts the family name first where a database wrote it before the initials", () => {
    expect(bibliographyName("Grosvenor A.")).toBe("Grosvenor, A.");
    expect(bibliographyName("van den Berg J.-M. K.")).toBe("van den Berg, J.-M. K.");
    expect(bibliographyName("Z. He")).toBe("Z. He");
    expect(bibliographyName("Huang,  Yiheng")).toBe("Huang, Yiheng");
    expect(bibliographyName("Ada Lovelace")).toBe("Ada Lovelace");
  });

  it("finds the family name in every form", () => {
    expect(["Grosvenor A.", "Z. He", "Huang, Yiheng", "Ada Lovelace"].map(familyName)).toEqual([
      "Grosvenor",
      "He",
      "Huang",
      "Lovelace",
    ]);
  });

  it("names the first authors in a list", () => {
    expect(authorLine(["Grosvenor A.", "Z. He", "Yang, Hui", "Ada Lovelace"])).toBe(
      "Grosvenor, He, Yang et al.",
    );
    expect(authorLine(["Z. He"])).toBe("He");
  });

  it("names the authors as a text does", () => {
    expect(authorsInText(["Z. He"])).toBe("He");
    expect(authorsInText(["Z. He", "Yang, Hui"])).toBe("He and Yang");
    expect(authorsInText(["Grosvenor A.", "Z. He", "Yang, Hui"])).toBe("Grosvenor et al.");
    expect(authorsInText([])).toBe("Unknown");
  });
});
