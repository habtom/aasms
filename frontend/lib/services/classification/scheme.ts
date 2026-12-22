import { createHash } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/** The study's facets with everything a classification needs, in their order. */
const FACET_INCLUDE = {
  categories: { orderBy: { order: "asc" } },
} satisfies Prisma.FacetInclude;

export type SchemeFacet = Prisma.FacetGetPayload<{ include: typeof FACET_INCLUDE }>;

export function loadScheme(studyId: string): Promise<SchemeFacet[]> {
  return prisma.facet.findMany({
    where: { studyId },
    include: FACET_INCLUDE,
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
}

/**
 * A facet whose answers are concepts in the paper's own words, to be coded into
 * categories by people (open coding). Its categories are not shown to the models.
 */
export const isKeywordFacet = (facet: { type: string }) =>
  facet.type === "OPEN" || facet.type === "OPEN_CODED";

/** Whether a paper may be in several categories: chosen so, or through several concepts. */
export const takesSeveral = (facet: { type: string; multiple: boolean }) =>
  facet.multiple || isKeywordFacet(facet);

/** Filled from a field of the record, without a model. */
export const isMetadataFacet = (facet: { metadataField: string | null }) =>
  Boolean(facet.metadataField);

/** Whether papers can be classified on the facet: one that takes categories needs some. */
export const isAnswerable = (facet: SchemeFacet) =>
  isKeywordFacet(facet) || facet.categories.length > 0;

/**
 * A short hash of what the models are told about a facet. A result made with another
 * version answered another question, for example before a definition was sharpened.
 */
export function facetVersion(facet: SchemeFacet): string {
  const told = [
    facet.name,
    facet.description ?? "",
    isKeywordFacet(facet) ? "keywords" : "categories",
    facet.multiple,
    facet.standardKey ?? "",
    facet.metadataField ?? "",
    facet.metadataTransform ?? "",
    // Coding the concepts of an open facet changes nothing about how they are found
    isKeywordFacet(facet)
      ? []
      : facet.categories.map((c) => [c.name, c.description ?? "", c.standardKey ?? ""]),
  ];
  return createHash("sha256").update(JSON.stringify(told)).digest("hex").slice(0, 12);
}

/** Whether an answer of the tool was given to another wording of the facet than now's. */
export const isOutdated = (
  result: { facetVersion: string | null; isManual: boolean; checkedAt: Date | null },
  version: string,
) => !result.isManual && !result.checkedAt && result.facetVersion !== version;

/** The facets in the form the python service takes. */
export function schemeForService(facets: SchemeFacet[]) {
  return facets.map((facet) => ({
    id: facet.id,
    name: facet.name,
    description: facet.description ?? "",
    type: isKeywordFacet(facet) ? "open" : "closed",
    multiple: facet.multiple,
    required: facet.required,
    standardKey: facet.standardKey,
    categories: isKeywordFacet(facet)
      ? []
      : facet.categories.map((c) => ({
          id: c.id,
          name: c.name,
          description: c.description ?? "",
          standardKey: c.standardKey,
        })),
  }));
}

/** The scheme as a run records it: words only, readable without the database. */
export function schemeForRecord(facets: SchemeFacet[]) {
  return facets.map((facet) => ({
    name: facet.name,
    description: facet.description,
    kind: isMetadataFacet(facet)
      ? "metadata"
      : isKeywordFacet(facet)
        ? "concepts"
        : facet.multiple
          ? "one or more categories"
          : "one category",
    version: facetVersion(facet),
    categories: isKeywordFacet(facet)
      ? undefined
      : facet.categories.map((c) => ({ name: c.name, definition: c.description })),
  }));
}
