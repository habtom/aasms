/** What the Analysis page can count by, and which facets make the usual systematic map. */
import { RESEARCH_TYPE } from "@/lib/research-type";
import type { DimensionConfig } from "@/types/analysis";

export interface MapFacetInfo {
  id: string;
  name: string;
  type: "CLOSED" | "OPEN" | "OPEN_CODED";
  standardKey?: string | null;
  metadataField?: string | null;
  metadataTransform?: string | null;
  categories: { id: string; name: string }[];
}

export interface DimensionOption {
  value: string;
  label: string;
  dimension: DimensionConfig;
  group: "record" | "facet";
  /** Concepts in the papers' own words: to count, but too many to cross */
  concepts: boolean;
}

export const dimensionValue = (dimension: DimensionConfig) =>
  dimension.type === "facet" ? `facet:${dimension.facetId}` : dimension.type;

/** Year, venue type and source category of the record, then the facets of the scheme. */
export function dimensionOptions(facets: MapFacetInfo[]): DimensionOption[] {
  const record = (type: DimensionConfig["type"], label: string): DimensionOption => ({
    value: type,
    label,
    dimension: { type },
    group: "record",
    concepts: false,
  });
  const bound = (field: string) => facets.some((f) => f.metadataField === field);
  return [
    record("publication-year", "Publication year"),
    // A facet that is read from the record shows the same thing in the study's words
    ...(bound("venueType") ? [] : [record("venue-type", "Venue type")]),
    record("source-category", "Source category"),
    ...facets
      .filter((f) => f.type === "OPEN" || f.categories.length > 0)
      .map((f): DimensionOption => {
        const dimension: DimensionConfig = { type: "facet", facetId: f.id };
        return {
          value: dimensionValue(dimension),
          label: f.type === "OPEN" ? `${f.name} (concepts)` : f.name,
          dimension,
          group: "facet",
          concepts: f.type === "OPEN",
        };
      }),
  ];
}

export interface MapChoice {
  rows: string;
  left: string;
  right: string;
}
export const NOTHING = "none";

/**
 * The map to start with, as Petersen et al. (2008) draw it: the topic in rows, the
 * contribution to the left and the research type to the right. With fewer facets, what
 * there is against the years.
 */
export function usualMap(facets: MapFacetInfo[], options: DimensionOption[]): MapChoice | null {
  const usable = options.filter((o) => o.group === "facet" && !o.concepts);
  if (usable.length === 0) return null;
  const facetOf = (o: DimensionOption) => facets.find((f) => f.id === o.dimension.facetId)!;
  const find = (key: string, words: RegExp) =>
    usable.find((o) => facetOf(o).standardKey === key) ??
    usable.find((o) => words.test(facetOf(o).name));
  const research = find(RESEARCH_TYPE, /research\s+(type|facet)/i);
  const contribution = find("contribution-type", /contribution/i);
  const method = find("research-method", /(research|evaluation)\s+method/i);
  const rest = usable.filter((o) => o !== research && o !== contribution);
  const rows = rest.find((o) => o !== method) ?? rest[0] ?? contribution ?? research!;
  const others = [contribution, research, ...rest].filter(
    (o): o is DimensionOption => o !== undefined && o !== rows,
  );
  // The research type belongs to the right, whatever stands on the left
  const right = research && research !== rows ? research : others[0];
  const left = others.find((o) => o !== right);
  return {
    rows: rows.value,
    left: left?.value ?? NOTHING,
    right: right?.value ?? "publication-year",
  };
}
