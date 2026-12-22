import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { addSourceViaAPI, createStudyWithCriteria, createStudyWithFacets } from "./helpers";

/** A study with two facets and papers that a person has included. */
async function studyWithIncludedPapers(request: APIRequestContext, title: string, papers = 3) {
  const study = await createStudyWithFacets(request, title);
  for (let i = 1; i <= papers; i++) {
    const source = await addSourceViaAPI(request, study.id, {
      title: `Planning Paper ${i}`,
      abstract: `Paper ${i} combines symbolic planning with a language model and evaluates it in simulation.`,
    });
    const included = await request.patch(`/api/studies/${study.id}/sources/${source.id}`, {
      data: { status: "INCLUDED" },
    });
    expect(included.ok()).toBeTruthy();
  }
  return study;
}

async function classify(page: Page, studyId: string, papers: number) {
  await page.goto(`/studies/${studyId}/classification`);
  await page.getByRole("button", { name: `Classify ${papers} papers` }).click();
  // The run goes on in the server; the counts of the scheme come with its end
  await expect(page.getByTestId("to-check")).toBeVisible({ timeout: 60_000 });
}

test.describe("Classification", () => {
  test("a standard facet is added and changed, and every change is on record", async ({
    page,
    request,
  }) => {
    const study = await createStudyWithCriteria(request, "Scheme Test");
    await page.goto(`/studies/${study.id}/classification`);

    await page.getByRole("button", { name: "Standard facets" }).click();
    await page
      .getByRole("dialog")
      .getByRole("listitem")
      .filter({ hasText: "Research type" })
      .getByRole("button", { name: "Add" })
      .click();
    await page.getByRole("button", { name: "Save" }).click();
    const facet = page.getByTestId("scheme-Research type");
    await expect(facet).toContainText("Validation research");

    await facet.getByRole("button", { name: "Change Research type" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("Kind of research");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("scheme-Kind of research")).toBeVisible();
    await expect(page.getByText(/New facet "Research type"/)).toBeVisible();
    await expect(page.getByText(/Kind of research/).last()).toBeVisible();
  });

  test("papers are classified, a person corrects one, and the correction stays", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "Classification Run Test");
    await classify(page, study.id, 3);

    await page.goto(`/studies/${study.id}/classification/check?all=1`);
    const facet = page.getByTestId("facet-Contribution");
    await facet.getByRole("button", { name: /^(Change|Answer)$/ }).click();
    await facet.getByText("Tool", { exact: true }).click();
    await facet.getByRole("button", { name: "Save" }).click();
    await expect(facet).toContainText("Set by a person");

    // Everything is asked again, but not what a person has set
    await page.goto(`/studies/${study.id}/classification`);
    await page.getByText("Everything again").click();
    await page.getByRole("button", { name: "Classify 3 papers" }).click();
    await expect(page.getByTestId("live-classification")).toHaveCount(0, { timeout: 60_000 });
    await page.goto(`/studies/${study.id}/classification/check?all=1`);
    await expect(page.getByTestId("facet-Contribution")).toContainText("Set by a person");
  });

  test("concepts are grouped into categories, and a step can be undone", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "Coding Test");
    await classify(page, study.id, 3);

    await page.getByRole("link", { name: "Group them into categories" }).click();
    const counts = page.getByTestId("coding-counts");
    await expect(counts).toContainText("0 placed");

    const concepts = page.getByRole("region", { name: "Concepts" });
    await concepts.getByRole("listitem").first().getByRole("checkbox").check();
    await page.getByRole("button", { name: "New category from 1" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("Symbolic planning");
    await page.getByRole("dialog").getByLabel("Definition").fill("Plans made of symbols.");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(counts).toContainText("1 placed");
    await expect(page.getByRole("region", { name: "Categories" })).toContainText(
      "Symbolic planning",
    );

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(counts).toContainText("0 placed");

    await page.getByRole("button", { name: "Suggest places" }).click();
    await page
      .getByRole("button", { name: /Take all/ })
      .first()
      .click();
    await expect(counts).not.toContainText(" 0 placed");
  });

  test("a second person classifies a sample, and the agreement is shown", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "Second Person Test", 2);
    await classify(page, study.id, 2);

    await page.getByLabel("Your name").fill("Second Reader");
    await page.getByLabel("Papers in a new sample").fill("2");
    await page.getByRole("button", { name: "Draw" }).click();
    await page.getByRole("button", { name: "Start" }).click();
    for (let i = 1; i <= 2; i++) {
      await expect(page.getByTestId("again-progress")).toContainText(`Paper ${i} of 2`);
      const facet = page.getByRole("region", { name: "Contribution" });
      await facet.getByText("Method", { exact: true }).click();
      // The facet with concepts has no categories yet: there is nothing to answer
      await page.getByRole("button", { name: "Save and go on" }).click();
    }
    await expect(page.getByText("All 2 papers are classified")).toBeVisible();
    await page.getByRole("link", { name: "Done" }).click();
    await expect(page.getByRole("row", { name: /Contribution/ })).toContainText("2");
  });
});
