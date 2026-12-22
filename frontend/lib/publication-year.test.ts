import { describe, it, expect } from "vitest";
import { formatPublicationDate, parsePublicationDate, publicationYear } from "./publication-year";

describe("publication dates", () => {
  it("gives the year of the stored date, wherever the reader is", () => {
    expect(publicationYear("2024-01-01T00:00:00.000Z")).toBe(2024);
    expect(publicationYear(new Date("2023-12-31T23:59:59.000Z"))).toBe(2023);
    expect(publicationYear(null)).toBeNull();
    expect(publicationYear("soon")).toBeNull();
  });

  it("reads dates as exports write them, always at midnight UTC", () => {
    const iso = (text: string) => parsePublicationDate(text)?.toISOString() ?? null;
    expect(iso("2023-03-15")).toBe("2023-03-15T00:00:00.000Z");
    expect(iso("2023")).toBe("2023-01-01T00:00:00.000Z");
    expect(iso("15 March 2023")).toBe("2023-03-15T00:00:00.000Z");
    expect(iso("Jan 1, 2024")).toBe("2024-01-01T00:00:00.000Z");
    expect(iso("in press")).toBeNull();
    expect(iso("  ")).toBeNull();
  });

  it("shows no day where only the year is known", () => {
    expect(formatPublicationDate("2024-01-01T00:00:00.000Z")).toBe("2024");
    expect(formatPublicationDate("2023-12-31T00:00:00.000Z")).toBe("2023");
    expect(formatPublicationDate("2023-03-15T00:00:00.000Z")).toBe("15 Mar 2023");
    expect(formatPublicationDate(null)).toBe("");
  });
});
