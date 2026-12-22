import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { TABLE_FORMATS, type PaperTable, type TableFormat } from "@/lib/latex";
import {
  filterMap,
  generateMappingTableCsv,
  loadStudyMap,
  crossTab,
  frequency,
  timeSeries,
} from "@/lib/services/analysis";
import { crossTable, frequencyTable, yearsTable } from "@/lib/services/paper/analysis-tables";
import { dimensionName } from "@/lib/services/analysis/dimension-utils";

const dimension = z
  .object({
    type: z.enum(["facet", "publication-year", "venue-type", "source-category", "grey-tier"]),
    facetId: z.string().optional(),
  })
  .refine((d) => d.type !== "facet" || d.facetId, "A facet needs its id");
const filters = z
  .array(
    z.object({
      dimension,
      operator: z.enum(["equals", "not-equals", "in", "not-in", "between"]),
      values: z.array(z.union([z.string(), z.number()])),
    }),
  )
  .optional();
const format = z.enum(["csv", "tex", "md"]);

const exportSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("frequency"), format, filters, dimension }),
  z.object({
    type: z.literal("crosstab"),
    format,
    filters,
    rowDimension: dimension,
    colDimension: dimension,
  }),
  z.object({ type: z.literal("years"), format, filters, dimension: dimension.nullish() }),
  z.object({ type: z.literal("mapping-table"), format: z.literal("csv") }),
]);

/** A table of the Analysis page as a file: CSV, LaTeX or Markdown. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const parsed = exportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const wanted = parsed.data;
    const file = (content: string, name: string, format: TableFormat) =>
      new NextResponse(content, {
        headers: {
          "Content-Type": TABLE_FORMATS[format].type,
          "Content-Disposition": `attachment; filename="${name}.${format}"`,
        },
      });
    if (wanted.type === "mapping-table") {
      return file(await generateMappingTableCsv(studyId), "mapping-table", "csv");
    }

    const map = filterMap(await loadStudyMap(studyId), wanted.filters);
    let table: PaperTable;
    if (wanted.type === "frequency") {
      table = frequencyTable(
        frequency(map, wanted.dimension),
        dimensionName(map, wanted.dimension),
      );
    } else if (wanted.type === "crosstab") {
      table = crossTable(
        crossTab(map, wanted.rowDimension, wanted.colDimension),
        dimensionName(map, wanted.rowDimension),
        dimensionName(map, wanted.colDimension),
      );
    } else {
      table = yearsTable(
        timeSeries(map, wanted.dimension ?? undefined),
        wanted.dimension ? dimensionName(map, wanted.dimension) : null,
      );
    }
    return file(TABLE_FORMATS[wanted.format].write(table), table.label, wanted.format);
  } catch (error) {
    console.error("Error exporting an analysis table:", error);
    return NextResponse.json({ error: "Failed to export the table" }, { status: 500 });
  }
}
