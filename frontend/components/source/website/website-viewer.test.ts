import { describe, expect, it } from "vitest";
import { framedPage } from "./website-viewer";

describe("a stored page as it is shown", () => {
  it("is a document of its own, whose links open in a new tab", () => {
    const framed = framedPage("<h1>Notes</h1><p>Text</p>", false);
    expect(framed).toMatch(
      /^<!doctype html><html><head><meta charset="utf-8"><base target="_blank">/,
    );
    expect(framed).toContain("<body><h1>Notes</h1><p>Text</p></body>");
  });

  it("shows a stored text as text, whatever it holds", () => {
    const framed = framedPage('Use <plan> & <img src=x onerror="steal()">', true);
    expect(framed).toContain(
      '<pre>Use &lt;plan&gt; &amp; &lt;img src=x onerror="steal()"&gt;</pre>',
    );
    expect(framed).not.toContain("<img");
  });
});
