export type CsvCell = string | number | boolean | null | undefined;

/**
 * Quote one cell. Quotes inside are doubled. A text cell that begins with
 * =, +, -, @ or a tab is prefixed with an apostrophe, so that a spreadsheet does
 * not run it as a formula: titles and model reasoning come from outside.
 */
function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * A CSV file with a header row. It starts with a byte order mark so that Excel
 * reads the file as UTF-8 (accents, umlauts) and ends with a line break.
 */
export function toCsv(header: string[], rows: CsvCell[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
