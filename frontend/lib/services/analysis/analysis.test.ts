import { describe, it, expect } from "vitest";
import { crossTab } from "./crosstab-service";
import { filterMap, type MapPaper, type StudyMap } from "./dimension-utils";
import { combinations, frequency } from "./frequency-service";
import { gaps } from "./gaps-service";
import { timeSeries } from "./timeseries-service";

const paper = (id: string, year: number | null, values: Record<string, string[]>): MapPaper => ({
  id,
  title: id,
  year,
  venueType: id === "p1" ? "JOURNAL" : null,
  sourceCategory: "FORMAL",
  greyTier: null,
  values: new Map(Object.entries(values)),
});

// Four included papers: one with two domains, one without any, one without a method
const map: StudyMap = {
  papers: [
    paper("p1", 2021, { domain: ["robots"], method: ["search"] }),
    paper("p2", 2023, { domain: ["robots", "web"], method: ["search"] }),
    paper("p3", 2023, { domain: ["web"] }),
    paper("p4", null, { method: ["learning"] }),
  ],
  facets: [
    {
      id: "domain",
      name: "Domain",
      concepts: false,
      labels: [
        { id: "robots", label: "Robots" },
        { id: "web", label: "Web" },
        { id: "games", label: "Games" },
        { id: "other", label: "Other" },
      ],
    },
    {
      id: "method",
      name: "Method",
      concepts: false,
      labels: [
        { id: "search", label: "Search" },
        { id: "learning", label: "Learning" },
      ],
    },
  ],
};
const domain = { type: "facet" as const, facetId: "domain" };
const method = { type: "facet" as const, facetId: "method" };

describe("counting papers on the map", () => {
  it("counts each paper once per value and says how many have none", () => {
    const result = frequency(map, domain);
    expect(result).toMatchObject({ total: 3, without: 1 });
    expect(result.items.map((i) => [i.label, i.count, i.percentage])).toEqual([
      ["Robots", 2, 66.7],
      ["Web", 2, 66.7],
      ["Games", 0, 0],
      ["Other", 0, 0],
    ]);
    expect(result.multiClassification).toMatchObject({
      isMultiClass: true,
      totalClassifications: 4,
      avgCategoriesPerSource: 1.3,
    });
  });

  it("keeps the years in order, with those in between", () => {
    const result = frequency(map, { type: "publication-year" });
    expect(result.items.map((i) => [i.label, i.count])).toEqual([
      ["2021", 1],
      ["2022", 0],
      ["2023", 2],
    ]);
    expect(result.without).toBe(1);
  });

  it("puts each paper into exactly one combination", () => {
    const result = combinations(map, "domain");
    expect(result.items.map((i) => [i.label, i.count])).toEqual([
      ["Robots + Web", 1],
      ["Robots only", 1],
      ["Web only", 1],
    ]);
    expect(result.total).toBe(3);
  });

  it("crosses two facets with totals in papers, not in cells", () => {
    const result = crossTab(map, domain, method);
    const cell = (row: string, col: string) =>
      result.cells.find((c) => c.rowId === row && c.colId === col)!;
    expect(cell("robots", "search")).toMatchObject({ count: 2, percentage: 100 });
    expect(cell("web", "search")).toMatchObject({ count: 1, sourceIds: ["p2"] });
    // p2 is in two cells of the column but is one paper
    expect(result.colTotals).toEqual([
      { id: "search", count: 2 },
      { id: "learning", count: 0 },
    ]);
    expect(result).toMatchObject({ grandTotal: 2, without: 2 });
  });

  it("draws the years per category, without papers that have no year or no value", () => {
    const result = timeSeries(map, method);
    expect(result).toMatchObject({ years: [2021, 2022, 2023], total: 2, without: 2 });
    expect(result.series).toEqual([{ id: "search", label: "Search", data: [1, 0, 1] }]);
    expect(timeSeries(map).series[0].data).toEqual([1, 0, 2]);
    expect(timeSeries({ ...map, papers: [] })).toEqual({
      years: [],
      series: [],
      total: 0,
      without: 0,
    });
  });

  it("filters by what a paper has and by what it has not", () => {
    const ids = (operator: "in" | "not-in" | "equals" | "not-equals", values: string[]) =>
      filterMap(map, [{ dimension: domain, operator, values }]).papers.map((p) => p.id);
    expect(ids("equals", ["web"])).toEqual(["p2", "p3"]);
    expect(ids("in", ["robots", "web"])).toEqual(["p1", "p2", "p3"]);
    expect(ids("not-equals", ["web"])).toEqual(["p1", "p4"]);
    expect(ids("not-in", ["robots", "web"])).toEqual(["p4"]);
    const years = filterMap(map, [
      { dimension: { type: "publication-year" }, operator: "between", values: [2022, 2023] },
    ]);
    expect(years.papers.map((p) => p.id)).toEqual(["p2", "p3"]);
  });

  it("finds thin places, but not in catch-all categories", () => {
    const result = gaps(map, 1);
    expect(result.singleDimensionGaps[0]).toMatchObject({
      facetName: "Domain",
      gaps: [],
      empty: [{ categoryName: "Games" }],
    });
    const crossed = result.crossTabGaps[0].gaps;
    expect(crossed.some((g) => g.rowLabel === "Other")).toBe(false);
    expect(crossed).toContainEqual(
      expect.objectContaining({ rowLabel: "Web", colLabel: "Search", count: 1 }),
    );
  });
});
