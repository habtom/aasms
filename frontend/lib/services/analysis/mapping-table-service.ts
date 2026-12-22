import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { OUTCOME_WORDS } from "@/lib/classification";
import { publicationYear } from "@/lib/publication-year";
import { toCsv } from "@/lib/services/export/csv";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import type { MappingTableResult, MappingTableSource } from "@/types/analysis";

interface MappingTableOptions {
  facetIds?: string[];
  includeMetadata?: ("title" | "authors" | "year" | "venue" | "sourceType")[];
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

/** What placesOf needs of a paper's analysis. */
export const PLACES_SELECT = {
  select: {
    classifications: {
      select: { facetId: true, value: true, category: { select: { name: true, order: true } } },
    },
    facetResults: { select: { facetId: true, outcome: true } },
  },
} satisfies Prisma.SourceAnalysisDefaultArgs;

const SELECT = {
  id: true,
  title: true,
  authors: true,
  publicationDate: true,
  venue: true,
  doi: true,
  sourceCategory: true,
  analysis: PLACES_SELECT,
} satisfies Prisma.SourceSelect;

/** A paper's words per facet: its categories or concepts, or in brackets why it has none. */
export function placesOf(
  analysis: Prisma.SourceAnalysisGetPayload<typeof PLACES_SELECT> | null,
  facetIds?: string[],
): Record<string, string[]> {
  const places: Record<string, { word: string; order: number }[]> = {};
  const wanted = (id: string) => !facetIds?.length || facetIds.includes(id);
  for (const c of analysis?.classifications ?? []) {
    const word = c.category?.name ?? c.value;
    if (!word || !wanted(c.facetId)) continue;
    const own = (places[c.facetId] ??= []);
    if (!own.some((p) => p.word === word)) own.push({ word, order: c.category?.order ?? 0 });
  }
  const words = Object.fromEntries(
    Object.entries(places).map(([id, own]) => [
      id,
      own.sort((a, b) => a.order - b.order).map((p) => p.word),
    ]),
  );
  for (const r of analysis?.facetResults ?? []) {
    if (!words[r.facetId] && wanted(r.facetId) && r.outcome !== "ASSIGNED") {
      words[r.facetId] = [`(${OUTCOME_WORDS[r.outcome]})`];
    }
  }
  return words;
}

/** The mapping table: every included paper with its place on the facets, page by page. */
export async function getMappingTableData(
  studyId: string,
  options: MappingTableOptions = {},
): Promise<MappingTableResult> {
  const {
    facetIds,
    includeMetadata = ["title", "authors", "year", "venue", "sourceType"],
    page = 1,
    pageSize = 50,
    sortBy = "title",
    sortOrder = "asc",
  } = options;
  const where = { studyId, ...INCLUDED_WHERE };
  const field = sortBy === "year" ? "publicationDate" : sortBy === "venue" ? "venue" : "title";
  const [total, sources] = await Promise.all([
    prisma.source.count({ where }),
    prisma.source.findMany({
      where,
      select: SELECT,
      orderBy: [{ [field]: sortOrder }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  const show = (name: (typeof includeMetadata)[number]) => includeMetadata.includes(name);
  return {
    sources: sources.map(
      (source): MappingTableSource => ({
        id: source.id,
        ...(show("title") && { title: source.title }),
        ...(show("authors") && { authors: source.authors }),
        ...(show("year") && { year: publicationYear(source.publicationDate) }),
        ...(show("venue") && { venue: source.venue }),
        ...(show("sourceType") && { sourceCategory: source.sourceCategory }),
        classifications: placesOf(source.analysis, facetIds),
      }),
    ),
    total,
    page,
    pageSize,
  };
}

/** The whole mapping table as a CSV file. */
export async function generateMappingTableCsv(
  studyId: string,
  facetIds?: string[],
): Promise<string> {
  const [facets, sources] = await Promise.all([
    prisma.facet.findMany({
      where: { studyId, ...(facetIds?.length ? { id: { in: facetIds } } : {}) },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true },
    }),
    prisma.source.findMany({
      where: { studyId, ...INCLUDED_WHERE },
      select: SELECT,
      orderBy: [{ title: "asc" }, { id: "asc" }],
    }),
  ]);
  return toCsv(
    ["ID", "Title", "Authors", "Year", "Venue", "DOI", "Source category"].concat(
      facets.map((f) => f.name),
    ),
    sources.map((source) => {
      const places = placesOf(source.analysis, facetIds);
      return [
        source.id,
        source.title,
        source.authors.join("; "),
        publicationYear(source.publicationDate),
        source.venue,
        source.doi,
        source.sourceCategory,
        ...facets.map((f) => (places[f.id] ?? []).join("; ")),
      ];
    }),
  );
}
