import { describe, it, expect } from "vitest";
import { toCsv } from "./csv";

describe("toCsv", () => {
  it("quotes every cell and doubles quotes inside", () => {
    const csv = toCsv(["title", "n"], [['A "quoted" title, with a comma', 3]]);

    expect(csv).toBe('\uFEFF"title","n"\r\n"A ""quoted"" title, with a comma","3"\r\n');
  });

  it("keeps line breaks inside a quoted cell", () => {
    const csv = toCsv(["reasoning"], [["first line\nsecond line"]]);

    expect(csv).toContain('"first line\nsecond line"');
  });

  it("writes empty cells for missing values", () => {
    expect(toCsv(["a", "b"], [[null, undefined]])).toBe('\uFEFF"a","b"\r\n"",""\r\n');
  });

  it("stops a spreadsheet from running text as a formula", () => {
    const csv = toCsv(["x"], [['=HYPERLINK("http://x")'], ["- a bullet"], ["@SUM(A1)"]]);

    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain(`"'- a bullet"`);
    expect(csv).toContain(`"'@SUM(A1)"`);
  });

  it("leaves numbers alone, negative ones included", () => {
    expect(toCsv(["x"], [[-0.5]])).toContain('"-0.5"');
  });
});
