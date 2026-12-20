import { describe, it, expect } from "vitest";
import { decodeUpload, detectDelimiter, parseCsv } from "./csv";

describe("parseCsv", () => {
  it("reads quotes, doubled quotes and line breaks inside quotes", () => {
    const text =
      '\uFEFFTitle,Decision\r\n"Agents, plans and ""tools""",include\n"Two\nlines",exclude\n\n';
    expect(parseCsv(text)).toEqual([
      ["Title", "Decision"],
      ['Agents, plans and "tools"', "include"],
      ["Two\nlines", "exclude"],
    ]);
  });

  it("finds the separator German Excel uses", () => {
    const text = "Titel;Entscheidung\nA paper; with a semicolon?;include";
    expect(detectDelimiter(text)).toBe(";");
    expect(parseCsv("Title;Decision\nPaper A;exclude")).toEqual([
      ["Title", "Decision"],
      ["Paper A", "exclude"],
    ]);
  });

  it("keeps empty cells and a last line without a line break", () => {
    expect(parseCsv("doi,title,decision\n,Paper B,include")).toEqual([
      ["doi", "title", "decision"],
      ["", "Paper B", "include"],
    ]);
  });

  it("falls back to commas for a single column", () => {
    expect(detectDelimiter("title\nPaper")).toBe(",");
  });
});

describe("decodeUpload", () => {
  it("reads UTF-8, and Windows-1252 from Excel", () => {
    expect(decodeUpload(new TextEncoder().encode("Über").buffer as ArrayBuffer)).toBe("Über");
    // "Über" in Windows-1252
    expect(decodeUpload(new Uint8Array([0xdc, 0x62, 0x65, 0x72]).buffer)).toBe("Über");
  });
});
