import { NextRequest, NextResponse } from "next/server";
import {
  getFrequencyData,
  getCrossTabData,
  generateMappingTableCsv,
} from "@/lib/services/analysis";
import { toCsv } from "@/lib/services/export/csv";
import type { ExportRequest, DimensionConfig, Filter } from "@/types/analysis";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: studyId } = await params;
    const body: ExportRequest = await request.json();

    const { type, format, config, filters } = body;

    if (!type || !format) {
      return NextResponse.json({ error: "type and format are required" }, { status: 400 });
    }

    if (format !== "csv") {
      return NextResponse.json(
        { error: "Only CSV format is currently supported for data export" },
        { status: 400 },
      );
    }

    let csvContent: string;
    let filename: string;

    switch (type) {
      case "frequency": {
        if (!config || !("dimension" in config) || !config.dimension) {
          return NextResponse.json(
            { error: "config.dimension is required for frequency export" },
            { status: 400 },
          );
        }

        const result = await getFrequencyData(
          studyId,
          config.dimension as DimensionConfig,
          filters,
        );

        csvContent = toCsv(
          ["Category", "Papers", "Percentage"],
          [
            ...result.items.map((item) => [item.label, item.count, item.percentage]),
            ["Papers with a value (n)", result.total, null],
            ["Included papers without a value", result.without, null],
          ],
        );

        filename = `frequency-${Date.now()}.csv`;
        break;
      }

      case "crosstab": {
        if (
          !config ||
          !("rowDimension" in config) ||
          !config.rowDimension ||
          !("colDimension" in config) ||
          !config.colDimension
        ) {
          return NextResponse.json(
            {
              error: "config.rowDimension and config.colDimension are required for crosstab export",
            },
            { status: 400 },
          );
        }

        const result = await getCrossTabData(
          studyId,
          config.rowDimension as DimensionConfig,
          config.colDimension as DimensionConfig,
          filters,
        );

        const count = (list: { id: string; count: number }[], id: string) =>
          list.find((t) => t.id === id)?.count ?? 0;
        csvContent = toCsv(
          ["", ...result.colLabels.map((c) => c.label), "Papers"],
          [
            ...result.rowLabels.map((row) => [
              row.label,
              ...result.colLabels.map(
                (col) =>
                  result.cells.find((c) => c.rowId === row.id && c.colId === col.id)?.count ?? 0,
              ),
              count(result.rowTotals, row.id),
            ]),
            [
              "Papers",
              ...result.colLabels.map((col) => count(result.colTotals, col.id)),
              result.grandTotal,
            ],
            ["Included papers without a value on one of the two", result.without],
          ],
        );

        filename = `crosstab-${Date.now()}.csv`;
        break;
      }

      case "mapping-table": {
        csvContent = await generateMappingTableCsv(studyId);
        filename = `mapping-table-${Date.now()}.csv`;
        break;
      }

      default:
        return NextResponse.json({ error: `Unknown export type: ${type}` }, { status: 400 });
    }

    // Return CSV as downloadable file
    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("Error exporting data:", error);
    return NextResponse.json(
      {
        error: "Failed to export data",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
