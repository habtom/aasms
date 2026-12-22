import { readFile } from "node:fs/promises";
import { test, expect, type Download, type Page } from "@playwright/test";
import JSZip from "jszip";
import {
  addKeptPaperWithPdf,
  addSourceViaAPI,
  classify,
  createStudyWithFacets,
  studyWithIncludedPapers,
} from "./helpers";

async function saved(page: Page, action: () => Promise<void>): Promise<[Download, string]> {
  const [download] = await Promise.all([page.waitForEvent("download"), action()]);
  return [download, await readFile(await download.path(), "utf8")];
}

test.describe("Analysis", () => {
  test("every tab opens before there is anything to count", async ({ page, request }) => {
    const study = await createStudyWithFacets(request, "Empty Analysis Test");
    await page.goto(`/studies/${study.id}/analysis`);
    await expect(page.getByRole("heading", { name: "Analysis Dashboard" })).toBeVisible();

    for (const [tab, words] of [
      ["Systematic Maps", "No included paper has a value on these facets yet."],
      ["Distributions", "No included paper has a value here yet."],
      ["Trends", "No included paper has a year yet."],
      ["Research Gaps", "3 categories without a paper"],
      ["Data Table", "No paper is included yet."],
      ["RQ Answers", "No classified sources yet"],
      ["For the Paper", "Research questions"],
    ]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByText(words).first()).toBeVisible();
    }
  });

  test("the flow diagram follows every paper", async ({ page, request }) => {
    const study = await createStudyWithFacets(request, "Flow Diagram Test");
    const kept = await addKeptPaperWithPdf(request, study.id, "Read and Left Out");
    await addSourceViaAPI(request, study.id, { title: "Not Looked At" });

    // A person reads the full text and excludes the paper
    await page.goto(`/studies/${study.id}/sources/${kept.id}`);
    await page.getByRole("button", { name: "Decide" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Exclude it").click();
    await expect(dialog.getByRole("radio", { name: "The full text", exact: true })).toBeChecked();
    await dialog.getByLabel("Criterion").selectOption("E1");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto(`/studies/${study.id}/analysis`);
    const diagram = page.getByRole("img", { name: /Flow diagram/ });
    await expect(diagram).toContainText("Added by hand (n = 2)");
    await expect(diagram).toContainText("1 not decided yet");
    await expect(diagram).toContainText("Excluded on the full text(n = 1)");
    await expect(diagram).toContainText("By the tool (n = 0), by a person (n = 1)");
    await expect(diagram).toContainText("E1 Short papers under 4 pages (n = 1)");
  });

  test("the map names the papers behind a bubble, and figure and table are saved", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "Map Test");
    await classify(page, study.id, 3);
    await page.goto(`/studies/${study.id}/analysis`);
    await page.getByRole("tab", { name: "Systematic Maps" }).click();

    const bubble = page.getByRole("button", { name: "Method, 2024: 3 papers" });
    await bubble.first().click();
    const list = page.getByRole("dialog");
    await expect(list).toContainText("3 papers");
    await expect(list.getByRole("link", { name: "Planning Paper 2" })).toBeVisible();
    await page.keyboard.press("Escape");

    const exports = page.getByRole("button", { name: "Export" });
    await exports.first().click();
    const [svg, drawing] = await saved(page, () =>
      page.getByRole("menuitem", { name: /SVG/ }).click(),
    );
    expect(svg.suggestedFilename()).toBe("systematic-map.svg");
    expect(drawing).toContain("Publication year");
    await exports.first().click();
    const [png] = await saved(page, () => page.getByRole("menuitem", { name: "PNG" }).click());
    expect(png.suggestedFilename()).toBe("systematic-map.png");
    await exports.nth(1).click();
    const [, tex] = await saved(page, () => page.getByRole("menuitem", { name: "LaTeX" }).click());
    expect(tex).toContain("Method & 3 & 3 \\\\");
    expect(tex).toContain("n = 3 papers with a value on both.");

    // The bars of the distributions are a figure as well
    await page.getByRole("tab", { name: "Distributions" }).click();
    await exports.first().click();
    const [, bars] = await saved(page, () => page.getByRole("menuitem", { name: /SVG/ }).click());
    expect(bars).toContain("3 (100.0%)");
  });

  test("answers are drafted from the counts, and a number of no table is marked", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "RQ Answers Test");
    await classify(page, study.id, 3);
    await page.goto(`/studies/${study.id}/analysis`);
    await page.getByRole("tab", { name: "RQ Answers" }).click();
    await page.getByRole("button", { name: "Draft the answers" }).click();
    await expect(page.getByText(/Method comes up in 3 papers \(100\.0%\)/).first()).toBeVisible();
    await expect(page.getByText(/Not in the tables: 987/).first()).toBeVisible();

    // They are kept, and outdated as soon as the numbers behind them are others
    const extra = await addSourceViaAPI(request, study.id, { title: "One More Paper" });
    await request.patch(`/api/studies/${study.id}/sources/${extra.id}`, {
      data: { status: "INCLUDED" },
    });
    await page.reload();
    await page.getByRole("tab", { name: "RQ Answers" }).click();
    await expect(page.getByText(/have changed since these drafts were written/)).toBeVisible();
  });

  test("the tables for the paper come in one file, with their references", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "Paper Tables Test", 2);
    await page.goto(`/studies/${study.id}/analysis`);
    await page.getByRole("tab", { name: "For the Paper" }).click();
    const [, tex] = await saved(page, () =>
      page.getByRole("button", { name: "All as LaTeX" }).click(),
    );
    expect(tex).toContain("\\caption{Included papers}");
    // Two papers of one author and year have keys of their own
    expect(tex).toContain("\\cite{a2024}");
    expect(tex).toContain("\\cite{a2024b}");
    const [, bib] = await saved(page, () =>
      page.getByRole("button", { name: "References (BibTeX)" }).click(),
    );
    expect(bib).toContain("@article{a2024,");
    expect(bib).toContain("@article{a2024b,");
  });

  test("everything behind the numbers comes in one package", async ({ page, request }) => {
    const study = await studyWithIncludedPapers(request, "Package Test", 2);
    await page.goto(`/studies/${study.id}/analysis`);
    await page.getByRole("tab", { name: "For the Paper" }).click();
    const [download] = await saved(page, () =>
      page.getByRole("button", { name: "Save the package" }).click(),
    );
    expect(download.suggestedFilename()).toMatch(/^replication-package-package-test-.+\.zip$/);
    const zip = await JSZip.loadAsync(await readFile(await download.path()));
    expect(Object.keys(zip.files)).toEqual(
      expect.arrayContaining(["README.md", "papers.csv", "references.bib", "tables/tables.tex"]),
    );
    expect(await zip.file("README.md")!.async("string")).toContain("| included | 2 |");
  });

  test("the method checklist takes what the data show and what people say", async ({
    page,
    request,
  }) => {
    const study = await studyWithIncludedPapers(request, "Method Test", 1);
    await page.goto(`/studies/${study.id}/method`);
    const ratio = page.getByTestId("method-ratio");
    await expect(ratio).toHaveText("8%");
    await expect(
      page.getByRole("checkbox", { name: "Define objectives and questions" }),
    ).toBeChecked();

    const manual = page.getByRole("listitem").filter({ hasText: "Manual search" });
    await manual.getByRole("checkbox").click();
    await expect(ratio).toHaveText("12%");
    await manual.getByRole("button", { name: "Note" }).click();
    await manual.getByRole("textbox").fill("Proceedings of ICAPS, 2020 to 2025");
    await manual.getByRole("button", { name: "Save" }).click();
    await expect(manual).toContainText("Proceedings of ICAPS, 2020 to 2025");

    await page.getByLabel("Theoretical validity").fill("One person screened most papers.");
    await page.getByLabel("Theoretical validity").blur();
    await expect(
      page.getByRole("checkbox", { name: "Discuss validity and limitations" }),
    ).toBeChecked();
    await expect(ratio).toHaveText("15%");
    await page.reload();
    await expect(page.getByLabel("Theoretical validity")).toHaveValue(
      "One person screened most papers.",
    );
  });

  test("the list of studies shows them all", async ({ page, request }) => {
    const alpha = `Study Alpha for List ${Date.now()}`;
    const beta = `Study Beta for List ${Date.now()}`;
    await createStudyWithFacets(request, alpha);
    await createStudyWithFacets(request, beta);
    await page.goto("/studies");
    await expect(page.getByText(alpha)).toBeVisible();
    await expect(page.getByText(beta)).toBeVisible();
  });
});
