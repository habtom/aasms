import { describe, expect, it } from "vitest";
import { dimensionOptions, usualMap, type MapFacetInfo } from "./map-dimensions";

const facet = (id: string, name: string, more: Partial<MapFacetInfo> = {}): MapFacetInfo => ({
  id,
  name,
  type: "CLOSED",
  categories: [{ id: `${id}1`, name: "One" }],
  ...more,
});
const mapOf = (facets: MapFacetInfo[]) => usualMap(facets, dimensionOptions(facets));

const topic = facet("t", "Topic", { type: "OPEN_CODED" });
const contribution = facet("c", "Contribution type", { standardKey: "contribution-type" });
const research = facet("r", "Kind of research", { standardKey: "research-type" });
const method = facet("m", "Research method", { standardKey: "research-method" });

describe("the map to start with", () => {
  it("is topic by contribution and research type, whatever the order of the facets", () => {
    const usual = { rows: "facet:t", left: "facet:c", right: "facet:r" };
    expect(mapOf([topic, contribution, research, method])).toEqual(usual);
    expect(mapOf([method, research, topic, contribution])).toEqual(usual);
  });

  it("makes do with fewer facets", () => {
    expect(mapOf([topic, research])).toEqual({ rows: "facet:t", left: "none", right: "facet:r" });
    expect(mapOf([topic])).toEqual({ rows: "facet:t", left: "none", right: "publication-year" });
    expect(mapOf([contribution, research])).toEqual({
      rows: "facet:c",
      left: "none",
      right: "facet:r",
    });
    // Concepts nobody has grouped yet are too many to cross
    expect(mapOf([facet("o", "Topic", { type: "OPEN", categories: [] })])).toBeNull();
  });
});

describe("dimensionOptions", () => {
  it("offers a facet instead of the record's field it is read from", () => {
    const venue = facet("v", "Venue", { metadataField: "venueType" });
    expect(dimensionOptions([venue]).map((o) => o.value)).toEqual([
      "publication-year",
      "source-category",
      "facet:v",
    ]);
  });
});
