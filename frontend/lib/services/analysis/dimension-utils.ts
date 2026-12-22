import { prisma } from "@/lib/db";
import { codeKey, commonSpelling } from "@/lib/codes";
import { publicationYear } from "@/lib/publication-year";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import { VENUE_TYPE_WORDS } from "@/lib/venue-type";
import type { DimensionConfig, Filter, LabeledItem } from "@/types/analysis";

/**
 * The papers behind every table and figure: those included in the study, each with its
 * place on every facet. All counts are worked out from this one list, so that they rest
 * on the same papers and every paper counts once per value.
 */

export interface MapPaper {
  id: string;
  title: string;
  year: number | null;
  venueType: string | null;
  sourceCategory: string;
  greyTier: string | null;
  /** Category ids per facet; for an open facet without categories, its concepts' keys */
  values: Map<string, string[]>;
}

export interface MapFacet {
  id: string;
  name: string;
  /** Its categories in their order, or the concepts found, the most common first */
  labels: LabeledItem[];
  /** The labels are concepts in the papers' own words, not categories */
  concepts: boolean;
}

export interface StudyMap {
  papers: MapPaper[];
  facets: MapFacet[];
}

export async function loadStudyMap(studyId: string): Promise<StudyMap> {
  const [facets, sources] = await Promise.all([
    prisma.facet.findMany({
      where: { studyId },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        type: true,
        categories: { orderBy: { order: "asc" }, select: { id: true, name: true } },
      },
    }),
    prisma.source.findMany({
      where: { studyId, ...INCLUDED_WHERE },
      orderBy: [{ title: "asc" }, { id: "asc" }],
      select: {
        id: true,
        title: true,
        publicationDate: true,
        venueType: true,
        sourceCategory: true,
        greyLiteratureTier: true,
        analysis: {
          select: {
            classifications: { select: { facetId: true, categoryId: true, value: true } },
          },
        },
      },
    }),
  ]);

  const open = new Set(facets.filter((f) => f.type === "OPEN").map((f) => f.id));
  const spellings = new Map<string, Map<string, string[]>>();
  const papers = sources.map((s): MapPaper => {
    const values = new Map<string, string[]>();
    for (const c of s.analysis?.classifications ?? []) {
      let value: string | null = c.categoryId;
      if (open.has(c.facetId)) {
        value = c.value ? codeKey(c.value) || null : null;
        if (value) {
          const words = spellings.get(c.facetId) ?? new Map<string, string[]>();
          words.set(value, [...(words.get(value) ?? []), c.value!]);
          spellings.set(c.facetId, words);
        }
      }
      if (!value) continue;
      const own = values.get(c.facetId) ?? [];
      if (!own.includes(value)) values.set(c.facetId, [...own, value]);
    }
    return {
      id: s.id,
      title: s.title,
      year: publicationYear(s.publicationDate),
      venueType: s.venueType,
      sourceCategory: s.sourceCategory,
      greyTier: s.greyLiteratureTier,
      values,
    };
  });

  return {
    papers,
    facets: facets.map((f) => ({
      id: f.id,
      name: f.name,
      concepts: f.type === "OPEN",
      labels:
        f.type === "OPEN"
          ? [...(spellings.get(f.id) ?? new Map<string, string[]>())]
              .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
              .map(([id, words]) => ({ id, label: commonSpelling(words) }))
          : f.categories.map((c) => ({ id: c.id, label: c.name })),
    })),
  };
}

const TIERS: LabeledItem[] = [
  { id: "TIER_1", label: "Tier 1" },
  { id: "TIER_2", label: "Tier 2" },
  { id: "TIER_3", label: "Tier 3" },
];

/** A paper's values on a dimension, each once; none when it has no value. */
export function valuesOf(paper: MapPaper, dimension: DimensionConfig): string[] {
  switch (dimension.type) {
    case "facet":
      return paper.values.get(dimension.facetId ?? "") ?? [];
    case "publication-year":
      return paper.year === null ? [] : [String(paper.year)];
    case "venue-type":
      return paper.venueType ? [paper.venueType] : [];
    case "source-category":
      return [paper.sourceCategory];
    case "grey-tier":
      return paper.greyTier ? [paper.greyTier] : [];
    default:
      return [];
  }
}

const BUILT_IN_NAMES: Record<Exclude<DimensionConfig["type"], "facet">, string> = {
  "publication-year": "Publication year",
  "venue-type": "Venue type",
  "source-category": "Source category",
  "grey-tier": "Grey literature tier",
};

export const dimensionName = (map: StudyMap, dimension: DimensionConfig): string =>
  dimension.type === "facet"
    ? (map.facets.find((f) => f.id === dimension.facetId)?.name ?? "Facet")
    : BUILT_IN_NAMES[dimension.type];

/** The values a dimension can have, in the order to show them. */
export function labelsOf(map: StudyMap, dimension: DimensionConfig): LabeledItem[] {
  switch (dimension.type) {
    case "facet": {
      const facet = map.facets.find((f) => f.id === dimension.facetId);
      if (!facet) throw new Error(`Facet not found: ${dimension.facetId}`);
      return facet.labels;
    }
    case "publication-year": {
      const years = map.papers.flatMap((p) => (p.year === null ? [] : [p.year]));
      if (years.length === 0) return [];
      const from = Math.min(...years);
      // Years without a paper are part of the picture
      return Array.from({ length: Math.max(...years) - from + 1 }, (_, i) => {
        const year = String(from + i);
        return { id: year, label: year };
      });
    }
    case "venue-type": {
      const used = new Set(map.papers.map((p) => p.venueType));
      return Object.entries(VENUE_TYPE_WORDS)
        .filter(([id]) => used.has(id))
        .map(([id, label]) => ({ id, label }));
    }
    case "source-category":
      return [
        { id: "FORMAL", label: "Formal" },
        { id: "GREY", label: "Grey" },
      ];
    case "grey-tier":
      return TIERS;
    default:
      throw new Error(`Unknown dimension type: ${dimension.type}`);
  }
}

/** Whether a paper passes a filter. A paper without a value passes only a "not" filter. */
export function passesFilter(paper: MapPaper, filter: Filter): boolean {
  const own = valuesOf(paper, filter.dimension);
  const wanted = filter.values.map(String);
  // Concepts are compared by what they say, not how they are spelled
  const has = (value: string) =>
    own.includes(value) || (filter.dimension.type === "facet" && own.includes(codeKey(value)));
  switch (filter.operator) {
    case "equals":
      return wanted.length === 0 || has(wanted[0]);
    case "in":
      return wanted.length === 0 || wanted.some(has);
    case "not-equals":
      return wanted.length === 0 || !has(wanted[0]);
    case "not-in":
      return !wanted.some(has);
    case "between": {
      const [from, to] = wanted.map(Number);
      return own.some((value) => Number(value) >= from && Number(value) <= to);
    }
    default:
      return true;
  }
}

/** The study's map with only the papers that pass every filter. */
export function filterMap(map: StudyMap, filters?: Filter[]): StudyMap {
  if (!filters?.length) return map;
  return { ...map, papers: map.papers.filter((p) => filters.every((f) => passesFilter(p, f))) };
}

export const percent = (count: number, total: number) =>
  total > 0 ? Math.round((count / total) * 1000) / 10 : 0;
