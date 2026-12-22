/**
 * Finding the words a model quoted in a paper's text, to show them where they stand.
 * Case, accents, punctuation and typographic variants do not matter, as in the python
 * service's check (screening_answers.py).
 */

export interface TextRange {
  start: number;
  end: number;
}

interface Word extends TextRange {
  word: string;
}

function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}\p{M}\u00ad]+/gu)) {
    const word = match[0]
      .normalize("NFKD")
      .replace(/[\p{M}\u00ad]/gu, "")
      .toLowerCase();
    // A ligature or fraction may split into several words' letters; keep them as one
    if (word) words.push({ word, start: match.index, end: match.index + match[0].length });
  }
  return words;
}

/** Where a quote stands in a text; parts around an ellipsis are found one by one. */
export function findQuote(quote: string | null | undefined, text: string): TextRange[] {
  const haystack = wordsOf(text);
  const ranges: TextRange[] = [];
  for (const part of (quote ?? "").split(/\.{3,}|\u2026|\[\s*\]/)) {
    const needle = wordsOf(part).map((w) => w.word);
    if (needle.length === 0) continue;
    for (let i = 0; i + needle.length <= haystack.length; i++) {
      if (needle.every((word, j) => haystack[i + j].word === word)) {
        ranges.push({ start: haystack[i].start, end: haystack[i + needle.length - 1].end });
        break;
      }
    }
  }
  return ranges;
}

export interface QuoteMark {
  quote: string | null | undefined;
  /** What the quote is evidence for, e.g. "I1" */
  label: string;
}

export interface TextSegment {
  text: string;
  /** The labels of the quotes that cover this stretch, none for plain text */
  labels: string[];
}

/** A text cut into stretches, each with the labels of the quotes that cover it. */
export function markQuotes(text: string, marks: QuoteMark[]): TextSegment[] {
  const covered = marks.flatMap((mark) =>
    findQuote(mark.quote, text).map((range) => ({ ...range, label: mark.label })),
  );
  const cuts = [...new Set([0, text.length, ...covered.flatMap((r) => [r.start, r.end])])].sort(
    (a, b) => a - b,
  );
  const segments: TextSegment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [start, end] = [cuts[i], cuts[i + 1]];
    const labels = [
      ...new Set(covered.filter((r) => r.start <= start && r.end >= end).map((r) => r.label)),
    ];
    const last = segments[segments.length - 1];
    if (last && last.labels.join() === labels.join()) last.text += text.slice(start, end);
    else segments.push({ text: text.slice(start, end), labels });
  }
  return segments;
}
