import { describe, expect, it } from "vitest";
import { placeOf } from "./pdf-places";

const paper = (more: object = {}) => ({ title: "Plans", doi: null, originalUrl: null, ...more });

describe("where a person gets a PDF", () => {
  it("names the library and leads to the page of the paper", () => {
    expect(placeOf(paper({ doi: "10.1109/LRA.2024.123" }))).toEqual({
      name: "IEEE Xplore",
      url: "https://doi.org/10.1109/lra.2024.123",
      free: false,
    });
    // Everything at ACM is free to read; doi.org does not know its own numbers
    expect(placeOf(paper({ doi: "https://doi.org/10.1145/1.2" }))).toMatchObject({ free: true });
    expect(placeOf(paper({ doi: "10.5555/3635637.3663273" }))).toEqual({
      name: "ACM Digital Library",
      url: "https://dl.acm.org/doi/10.5555/3635637.3663273",
      free: false,
    });
    expect(placeOf(paper({ doi: "10.1016/S0004-3702(98)00023-X" })).url).toBe(
      "https://doi.org/10.1016/s0004-3702(98)00023-x",
    );
    expect(placeOf(paper({ doi: "10.9999/x" })).name).toBe("The publisher");
  });

  it("prefers a free copy elsewhere to a library that wants a sign-in", () => {
    const at = (url: string) =>
      placeOf(paper({ doi: "10.1109/x.1", openAccessUrls: [url, "https://b.example.org"] }));
    expect(at("https://www.research.example.org/1.pdf")).toEqual({
      name: "research.example.org",
      url: "https://www.research.example.org/1.pdf",
      free: true,
    });
    expect(at("https://arxiv.org/pdf/2301.04567").name).toBe("arXiv");
    // Free at the publisher itself: its page, which says so
    expect(at("https://ieeexplore.ieee.org/ielx7/1.pdf")).toEqual({
      name: "IEEE Xplore",
      url: "https://doi.org/10.1109/x.1",
      free: true,
    });
  });

  it("goes by the record's own address without a DOI, or else to a search", () => {
    expect(placeOf(paper({ originalUrl: "https://openreview.net/forum?id=1" }))).toEqual({
      name: "openreview.net",
      url: "https://openreview.net/forum?id=1",
      free: false,
    });
    const stamp = "https://ieeexplore.ieee.org/stamp/stamp.jsp?arnumber=9305204";
    expect(placeOf(paper({ originalUrl: stamp, doi: "nan" }))).toMatchObject({
      name: "IEEE Xplore",
      url: "https://ieeexplore.ieee.org/document/9305204",
    });
    expect(placeOf(paper({ title: "Plans & acts" })).url).toBe(
      "https://scholar.google.com/scholar?q=%22Plans%20%26%20acts%22",
    );
  });
});
