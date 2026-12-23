import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PdfUploadCard } from "./pdf-upload-card";

const place = { name: "IEEE Xplore", url: "https://ieeexplore.ieee.org/document/1", free: false };
const shown = (props: Partial<Parameters<typeof PdfUploadCard>[0]>) =>
  renderToStaticMarkup(
    <PdfUploadCard
      studyId="s1"
      sourceId="p1"
      included={false}
      place={place}
      onDone={() => {}}
      {...props}
    />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("the card that takes a paper's PDF", () => {
  it("says for a paper that passed that its PDF is screened, and offers to do without", () => {
    const text = shown({});
    expect(text).toContain("Its full text is missing");
    expect(text).toContain("With its PDF it is screened again, on the full text.");
    expect(text).toContain("Upload and screen");
    expect(text).toContain("Include the paper without its full text");
    expect(text).toContain("Get it: IEEE Xplore");
  });

  it("only keeps the PDF of a paper that is included already", () => {
    const text = shown({ included: true });
    expect(text).toContain("The paper is included without it.");
    expect(text).toMatch(/ Upload (?!and screen)/);
    expect(text).not.toContain("Upload and screen");
    expect(text).not.toContain("Include the paper without its full text");
  });

  it("takes a copy with text in the place of a PDF that holds none", () => {
    const why = "The PDF is a scan: its pages are pictures, and the tool reads only text.";
    const text = shown({ withoutText: why, screens: false });
    expect(text).toContain("Its PDF holds no text");
    expect(text).toContain(`${why} The classification and the search read the text of a PDF`);
    expect(text).toContain("it takes the place of this one");
    expect(text).not.toContain("Its full text is missing");
    expect(text).not.toContain("Upload and screen");
    // A paper that waits for its full text: no model is asked meanwhile, and it is screened on
    // the new PDF, or a person reads it and decides
    const waiting = shown({ withoutText: why, screens: true });
    expect(waiting).toContain(`${why} No model is asked about a file without text`);
    expect(waiting).toContain("the paper is screened on it");
    expect(waiting).toContain("Or read the paper and decide yourself.");
    expect(waiting).toContain("Upload and screen");
  });
});
