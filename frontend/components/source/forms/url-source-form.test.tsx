import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageForForm } from "@/lib/services/pages/read";
import { PageRead } from "./url-source-form";

const read: Extract<PageForForm, { read: true }> = {
  read: true,
  kind: "page",
  url: "https://blog.example.org/notes",
  title: "Hybrid Planning Notes",
  authors: ["Ada Example"],
  publicationDate: "2025-03-14",
  venue: "The Example Blog",
  abstract: "Notes.",
  doi: "",
  keywords: [],
  found: {
    title: "the tags for social sites",
    authors: "the tags for social sites",
    published: "the page itself",
  },
  words: 1240,
  thin: false,
  recordOnly: false,
  wholePage: false,
  pdf: null,
  notes: [],
};
const shown = (page: PageForForm) =>
  renderToStaticMarkup(<PageRead page={page} />)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");

describe("what reading a page gave", () => {
  it("names what was read, where it stands, and that the text will be stored", () => {
    const text = shown(read);
    expect(text).toContain("Read from the page: its title, its authors and its date.");
    expect(text).toContain("They stand in the tags for social sites and the page itself.");
    expect(text).toContain(
      "The text of the page has 1,240 words. It is stored when you add the source.",
    );
  });

  it("says that a PDF will be stored instead", () => {
    const text = shown({
      ...read,
      kind: "pdf",
      words: 0,
      pdf: { address: "https://repository.example.org/notes.pdf", pages: 12, bytes: 9000 },
    });
    expect(text).toContain(
      "The address gives a PDF of 12 pages (https://repository.example.org/notes.pdf).",
    );
    expect(text).not.toContain("The text of the page has");
  });

  it("says when too little text is there to store, with the note of the reader", () => {
    const note = "A program finds only 4 words of text on this page.";
    const text = shown({ ...read, thin: true, words: 4, notes: [note] });
    expect(text).toContain(
      "The text of the page is not stored: there is too little of it (4 words).",
    );
    expect(text).toContain(note);
  });

  it("says when the page only describes a paper", () => {
    expect(shown({ ...read, recordOnly: true, words: 180 })).toContain(
      "The text of the page is not stored: the page describes a paper and is not the paper.",
    );
  });

  it("says when the text is all the page shows", () => {
    expect(shown({ ...read, wholePage: true })).toContain(
      "The text of the page has 1,240 words, which is all the page shows: no main part could be told apart.",
    );
  });

  it("gives the reason when the page was not read, and that the source can still be added", () => {
    const text = shown({ read: false, reason: "ACM does not let programs read its site." });
    expect(text).toContain("The page was not read.");
    expect(text).toContain("ACM does not let programs read its site.");
    expect(text).toContain("You can still add the source");
  });
});
