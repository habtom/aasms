"use client";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { NOTHING, type DimensionOption } from "@/lib/map-dimensions";

const GROUPS = [
  { group: "facet", label: "Facets of the scheme" },
  { group: "record", label: "From the record" },
] as const;

/** Chooses what to count by: a facet, or a field of the record. */
export function DimensionSelector({
  value,
  onValueChange,
  options,
  none,
  label,
  className = "w-[220px]",
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: DimensionOption[];
  /** Words for choosing nothing, where that is possible */
  none?: string;
  /** What it is for, for screen readers */
  label: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger className={className} aria-label={label}>
        <SelectValue placeholder="Choose" />
      </SelectTrigger>
      <SelectContent>
        {none && <SelectItem value={NOTHING}>{none}</SelectItem>}
        {GROUPS.map(({ group, label: title }) => {
          const own = options.filter((o) => o.group === group);
          return own.length === 0 ? null : (
            <SelectGroup key={group}>
              <SelectLabel>{title}</SelectLabel>
              {own.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          );
        })}
      </SelectContent>
    </Select>
  );
}
