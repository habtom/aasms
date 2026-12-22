import { NextRequest, NextResponse } from "next/server";
import { isTableFormat, TABLE_FORMATS, type TableFormat } from "@/lib/latex";
import { studyTables } from "@/lib/services/paper/study-tables";

const PREVIEW_ROWS = 5;

const file = (content: string, name: string, format: TableFormat) =>
  new NextResponse(content, {
    headers: {
      "Content-Type": TABLE_FORMATS[format].type,
      "Content-Disposition": `attachment; filename="${name}.${format}"`,
    },
  });

/**
 * The tables a mapping study reports, filled from the study. Without a format: what there
 * is, with the first rows of each. With ?format=tex|md|csv&table=<id>: one table as a
 * file; without the table's id all of them in one LaTeX or Markdown file.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const query = request.nextUrl.searchParams;
    const format = query.get("format");
    if (format !== null && !isTableFormat(format)) {
      return NextResponse.json({ error: `Unknown format: ${format}` }, { status: 400 });
    }
    const tables = await studyTables(studyId);
    if (format === null) {
      return NextResponse.json({
        tables: tables.map(({ table, ...entry }) => ({
          ...entry,
          caption: table.caption,
          columns: table.columns.map((c) => ({ title: c.title, numeric: c.numeric ?? false })),
          preview: table.rows
            .slice(0, PREVIEW_ROWS)
            .map((row) =>
              row.map((c) => (c !== null && typeof c === "object" ? c.text : (c ?? ""))),
            ),
          rows: table.rows.length,
          note: table.note ?? null,
        })),
      });
    }

    const { write } = TABLE_FORMATS[format];
    const wanted = query.get("table");
    if (wanted !== null) {
      const entry = tables.find((t) => t.id === wanted);
      if (!entry) return NextResponse.json({ error: "No such table" }, { status: 404 });
      return file(write(entry.table), entry.table.label, format);
    }
    if (format === "csv") {
      return NextResponse.json({ error: "A CSV file holds one table" }, { status: 400 });
    }
    return file(tables.map((t) => write(t.table)).join("\n"), "tables", format);
  } catch (error) {
    console.error("Error writing the tables for the paper:", error);
    return NextResponse.json({ error: "Failed to write the tables" }, { status: 500 });
  }
}
