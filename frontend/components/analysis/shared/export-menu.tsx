"use client";

import { useState, type RefObject } from "react";
import { Download, FileText, Image as Picture, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TABLE_FORMATS, type TableFormat } from "@/lib/latex";
import { saveFigure } from "../charts/svg-export";

const FIGURES = [
  { format: "svg", label: "SVG, for the paper" },
  { format: "png", label: "PNG" },
] as const;

/** Saves what a card shows: its figure, and its numbers as a table. */
export function ExportMenu({
  name,
  figure,
  table,
}: {
  name: string;
  /** The element that holds the figure, marked with data-figure */
  figure?: RefObject<HTMLElement | null>;
  table?: (format: TableFormat) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The file could not be saved");
    } finally {
      setBusy(false);
    }
  };
  const drawn = () => figure?.current?.querySelector<SVGSVGElement>("[data-figure] svg") ?? null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy}>
          {busy ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Download className="mr-1.5 h-4 w-4" />
          )}
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {figure && (
          <>
            <DropdownMenuLabel>Figure</DropdownMenuLabel>
            {FIGURES.map(({ format, label }) => (
              <DropdownMenuItem
                key={format}
                onClick={() =>
                  run(() => {
                    const svg = drawn();
                    if (!svg) throw new Error("There is no figure to save");
                    return saveFigure(svg, name, format);
                  })
                }
              >
                <Picture className="mr-2 h-4 w-4" />
                {label}
              </DropdownMenuItem>
            ))}
          </>
        )}
        {figure && table && <DropdownMenuSeparator />}
        {table && (
          <>
            <DropdownMenuLabel>Table</DropdownMenuLabel>
            {(Object.keys(TABLE_FORMATS) as TableFormat[]).map((format) => (
              <DropdownMenuItem key={format} onClick={() => run(() => table(format))}>
                <FileText className="mr-2 h-4 w-4" />
                {TABLE_FORMATS[format].label}
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
