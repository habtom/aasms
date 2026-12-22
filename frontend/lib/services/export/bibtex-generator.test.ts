import { describe, it, expect } from "vitest";
import {
  citeKeys,
  generateBibTeXEntry,
  generateBibTeXFile,
  withoutFields,
} from "./bibtex-generator";

// Minimal Source-like object for testing
function makeSource(overrides: Record<string, unknown> = {}) {
  return {
    id: "1",
    title: "A Test Paper",
    authors: ["John Smith", "Jane Doe"],
    publicationDate: new Date("2024-06-15"),
    venue: "Journal of Testing",
    venueType: "JOURNAL",
    doi: "10.1234/test.2024",
    abstract: "This is a test abstract.",
    keywords: ["testing", "vitest"],
    bibtex: null,
    originalUrl: null,
    ...overrides,
  } as any;
}

describe("generateBibTeXEntry", () => {
  it("generates a basic article entry", () => {
    const source = makeSource();
    const result = generateBibTeXEntry(source);

    expect(result).toContain("@article{smith2024,");
    expect(result).toContain("title = {{A Test Paper}}");
    expect(result).toContain("author = {John Smith and Jane Doe}");
    expect(result).toContain("year = {2024}");
    expect(result).toContain("journal = {Journal of Testing}");
    expect(result).toContain("doi = {10.1234/test.2024}");
    expect(result).toContain("abstract = {This is a test abstract.}");
    expect(result).toContain("keywords = {testing, vitest}");
  });

  it("returns existing bibtex if present", () => {
    const source = makeSource({ bibtex: "@article{existing, title={Existing}}" });
    const result = generateBibTeXEntry(source);
    expect(result).toBe("@article{existing, title={Existing}}");
  });

  it("uses inproceedings for conference papers", () => {
    const source = makeSource({ venueType: "CONFERENCE" });
    const result = generateBibTeXEntry(source);
    expect(result).toContain("@inproceedings{");
    expect(result).toContain("booktitle = {Journal of Testing}");
  });

  it("uses misc for blog posts", () => {
    const source = makeSource({ venueType: "BLOG" });
    const result = generateBibTeXEntry(source);
    expect(result).toContain("@misc{");
  });

  it("defaults to article when no venueType", () => {
    const source = makeSource({ venueType: null });
    const result = generateBibTeXEntry(source);
    expect(result).toContain("@article{");
  });

  it("escapes special characters", () => {
    const source = makeSource({ title: "Testing & Analysis: 100% Success with $" });
    const result = generateBibTeXEntry(source);
    expect(result).toContain("Testing \\& Analysis: 100\\% Success with \\$");
  });

  it("handles source with no authors", () => {
    const source = makeSource({ authors: [] });
    const result = generateBibTeXEntry(source);
    expect(result).not.toContain("author =");
    expect(result).toContain("@article{unknown2024,");
  });

  it("handles source with no date", () => {
    const source = makeSource({ publicationDate: null });
    const result = generateBibTeXEntry(source);
    expect(result).not.toContain("year =");
    expect(result).toContain("@article{smith,");
  });

  it("handles source with no venue", () => {
    const source = makeSource({ venue: null });
    const result = generateBibTeXEntry(source);
    expect(result).not.toContain("journal =");
  });

  it("handles completely minimal source", () => {
    const source = makeSource({
      title: null,
      authors: [],
      publicationDate: null,
      venue: null,
      doi: null,
      abstract: null,
      keywords: [],
    });
    const result = generateBibTeXEntry(source);
    expect(result).toContain("@article{unknown,");
    expect(result).toContain("}");
  });
});

describe("generateBibTeXFile", () => {
  it("gives every paper a key of its own, also next to the databases' keys", () => {
    const sources = [
      makeSource({ id: "a" }),
      makeSource({ id: "b", authors: ["Smith J."] }),
      makeSource({ id: "c", bibtex: "@inproceedings{Kim:2024, title={One}}" }),
      makeSource({ id: "d", bibtex: "@article{Kim:2024,\n title={Two}}" }),
      makeSource({ id: "e", authors: ["Müller, Åsa"], publicationDate: null }),
    ];
    expect([...citeKeys(sources).values()]).toEqual([
      "smith2024",
      "smith2024b",
      "Kim:2024",
      "Kim:2024b",
      "muller",
    ]);
    // A paper that comes later changes no key that is already cited
    const later = makeSource({ id: "f", authors: ["Smith, Ann"] });
    const keys = citeKeys([...sources, later]);
    for (const [id, key] of citeKeys(sources)) expect(keys.get(id)).toBe(key);
    expect(keys.get("f")).toBe("smith2024c");
    const file = generateBibTeXFile(sources, citeKeys(sources));
    expect(file).toContain("@article{smith2024b,");
    expect(file).toContain("author = {Smith, J.}");
    expect(file).toContain("@inproceedings{Kim:2024, title={One}}");
    expect(file).toContain("@article{Kim:2024b,\n title={Two}}");
  });

  it("returns empty string for no sources", () => {
    expect(generateBibTeXFile([], new Map())).toBe("");
  });

  it("joins entries with double newlines", () => {
    const sources = [makeSource(), makeSource({ title: "Second Paper" })];
    const result = generateBibTeXFile(sources, citeKeys(sources));
    expect(result).toContain("\n\n");
    expect(result.split("@article{").length).toBe(3); // 2 entries + 1 from split
  });
});

describe("withoutFields", () => {
  const leave = (bibtex: string) => withoutFields(bibtex, ["abstract", "file"]);

  it("takes fields out of a stored entry, whatever they hold", () => {
    expect(
      leave(
        "@article{k,\n title = {A {B}},\n abstract = {We {plan}, a lot. abstract = x},\n year = 2024\n}",
      ),
    ).toBe("@article{k,\n title = {A {B}},\n year = 2024\n}");
    expect(
      leave('@article{k, Abstract="We say {"}plan{"}, here", year="2024", file = {/a.pdf}}'),
    ).toBe('@article{k, year="2024"}');
    expect(leave("@article{k, year = 2024, abstract = short\n}")).toBe("@article{k, year = 2024}");
  });

  it("leaves the other entries as they are", () => {
    const entry = "@article{k,\n title = {The abstract = of it},\n year = {2024}\n}";
    expect(leave(entry)).toBe(entry);
  });
});
