/** Rough text measures for figures drawn as SVG, which do not break lines by themselves. */

const NARROW = /[iljftrI.,:;'|()[\]\s]/;
const WIDE = /[mwMW%@]/;

/** About how wide a text is in a sans serif font of this size. */
export function textWidth(text: string, size: number): number {
  let units = 0;
  for (const c of text)
    units += NARROW.test(c) ? 0.32 : WIDE.test(c) ? 0.86 : /[A-Z]/.test(c) ? 0.68 : 0.54;
  return units * size;
}

/** The text on lines no wider than `width`; what goes over the last line ends in "…". */
export function wrapText(text: string, width: number, size: number, maxLines = 3): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    const longer = line ? `${line} ${word}` : word;
    if (!line || textWidth(longer, size) <= width) line = longer;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] += "…";
  }
  return lines.map((l) => cutText(l, width, size));
}

/** The text on one line, cut where it gets wider than `width`. */
export function cutText(text: string, width: number, size: number): string {
  if (textWidth(text, size) <= width) return text;
  let cut = text.replace(/…$/, "");
  while (cut.length > 1 && textWidth(`${cut}…`, size) > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}
