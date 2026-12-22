import { describe, it, expect } from "vitest";
import { venueTypeOf } from "./venue-type";

describe("venueTypeOf", () => {
  it("reads what each database's export says", () => {
    expect(venueTypeOf({ document_type: "Article" }, "Robotics")).toBe("JOURNAL");
    expect(venueTypeOf({ document_type: "Conference paper" }, "LNCS")).toBe("CONFERENCE");
    expect(venueTypeOf({ document_type: "Book chapter" }, "A Handbook")).toBe("BOOK_CHAPTER");
    expect(venueTypeOf({ entry_type: "inproceedings" }, "ICSE '24")).toBe("CONFERENCE");
    expect(venueTypeOf({ entry_type: "article" }, "Proc. VLDB Endow.")).toBe("JOURNAL");
    expect(venueTypeOf({ ieee_id: "IEEE Conferences" }, "IROS")).toBe("CONFERENCE");
    expect(venueTypeOf({ ieee_id: "IEEE Early Access Articles" }, "TSE")).toBe("JOURNAL");
    expect(
      venueTypeOf({ csv_columns: { publicationTypes: "JournalArticle", id: "9" } }, "Nature"),
    ).toBe("JOURNAL");
  });

  it("tells workshops and symposia by their names", () => {
    const paper = { document_type: "Conference paper" };
    expect(venueTypeOf(paper, "1st International Workshop on Agents")).toBe("WORKSHOP");
    expect(venueTypeOf(paper, "IEEE Symposium on Robot Control")).toBe("SYMPOSIUM");
    expect(venueTypeOf(null, "Proceedings of the 3rd Workshop on Plans")).toBe("WORKSHOP");
  });

  it("knows preprint servers, and says nothing when nothing is known", () => {
    expect(venueTypeOf({ document_type: "Article" }, "arXiv")).toBe("PREPRINT_SERVER");
    expect(venueTypeOf(null, "Somewhere")).toBeNull();
    expect(venueTypeOf({ document_type: NaN }, null)).toBeNull();
  });
});
