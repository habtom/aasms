import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addSourceViaAPI, createStudyViaAPI, tinyPdf } from "./helpers";

/**
 * The search in the texts on the Sources page: the texts of the stored PDFs are read once,
 * by themselves, and a search then names the papers, the page and the place of each find.
 */
async function addPaperWithPdf(
  request: APIRequestContext,
  studyId: string,
  title: string,
  ...pages: string[][]
) {
  const [first, ...more] = pages;
  const added = await request.post(`/api/studies/${studyId}/sources/add`, {
    multipart: {
      metadata: JSON.stringify({
        sourceType: "pdf",
        title,
        authors: ["Author A"],
        abstract: "An abstract without the words of the search.",
        venue: "Test Conference",
        publicationDate: "2024-01-15",
        sourceCategory: "FORMAL",
      }),
      file: { name: "paper.pdf", mimeType: "application/pdf", buffer: tinyPdf(first, ...more) },
    },
  });
  if (!added.ok()) throw new Error(`Failed to add a paper: ${await added.text()}`);
  return (await added.json()).data;
}

/** Reading the texts goes on in the server; the page asks every other second how far it is */
const READ = { timeout: 30_000 };
const box = (page: Page) => page.getByRole("textbox", { name: /Search/ });
const status = (page: Page) => page.getByTestId("text-search-status");
const rowOf = (page: Page, title: string) => page.getByRole("row").filter({ hasText: title });

test.describe("Search in the texts", () => {
  test("the texts are read once, and a search names the page of what it finds", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, `Text Search ${Date.now()}`);
    await addPaperWithPdf(
      request,
      study.id,
      "Planning with Models",
      ["Planning with Models", "We combine a symbolic planner with a language model."],
      ["2 Evaluation", "The agent is tested on the quokka benchmark, a long-", "horizon suite."],
      ["3 Conclusion", "Long-horizon tasks stay hard. The quokka tasks show it."],
    );
    await addPaperWithPdf(request, study.id, "Hierarchies of Tasks", [
      "Hierarchies of Tasks",
      "A hybrid planner decomposes a task into a hierarchy of subtasks.",
    ]);
    await addSourceViaAPI(request, study.id, {
      title: "Only a Record",
      abstract: "We survey benchmarks, among them the quokka suite of household tasks.",
    });

    await page.goto(`/studies/${study.id}/sources`);
    await expect(page.getByRole("row")).toHaveCount(4);
    // As before: the box filters by title while one types
    await box(page).fill("hierarch");
    await expect(page.getByRole("row")).toHaveCount(2);
    await box(page).fill("quokka");
    await expect(page.getByText("No sources found in this category.")).toBeVisible();

    // Switched to the texts, the same word is found inside the papers. Nobody has to ask
    // for the texts to be read first
    await page.getByRole("button", { name: "In the full texts" }).click();
    await expect(status(page)).toContainText("The search reads the text of 2 papers", READ);
    await expect(status(page)).toContainText(
      "1 paper has no PDF or page stored, and only its record is searched",
    );
    await expect(page.getByTestId("text-search-found")).toContainText("Found in 2 of 3 papers");
    await expect(page.getByRole("row")).toHaveCount(3);

    // The paper with the word on most pages comes first, each find with its page
    const first = page.getByRole("row").nth(1);
    await expect(first).toContainText("Planning with Models");
    await expect(first.getByTestId("found-in")).toContainText("On 2 pages of its PDF");
    await expect(first.getByTestId("found-in")).toContainText("p. 2");
    await expect(first.getByTestId("found-in")).toContainText("p. 3");
    await expect(first.locator("mark").first()).toHaveText("quokka");
    const record = rowOf(page, "Only a Record").getByTestId("found-in");
    await expect(record).toContainText("abstract");
    await expect(record).toContainText("In its record");
    await expect(record.locator("mark")).toHaveText("quokka");

    // Words in quotation marks stand together; a word divided at the end of a line is whole
    await box(page).fill('"long-horizon suite"');
    await expect(page.getByTestId("text-search-found")).toContainText("Found in 1 of 3 papers");
    await expect(rowOf(page, "Planning with Models").getByTestId("found-in")).toContainText(
      "On 1 page of its PDF",
    );
    await expect(rowOf(page, "Planning with Models").getByTestId("found-in")).toContainText(
      "long-horizon suite",
    );

    // Alternatives, an ending left open, a word left out, and a word that says nothing
    await box(page).fill("the hierarch* OR quokka -survey");
    await expect(page.getByTestId("text-search-found")).toContainText("Found in 2 of 3 papers");
    await expect(page.getByTestId("text-search-ignored")).toContainText(
      "Not searched for, being too common or no word: the.",
    );
    await expect(rowOf(page, "Hierarchies of Tasks").locator("mark").first()).toHaveText(
      /hierarch/i,
    );
    await expect(rowOf(page, "Only a Record")).toHaveCount(0);

    await box(page).fill("the of");
    await expect(status(page)).toContainText("Nothing of this is searched for");
    await expect(page.getByRole("row")).toHaveCount(4);

    await box(page).fill("zzzyx");
    await expect(page.getByTestId("text-search-found")).toContainText("Found in 0 of 3 papers");
    await expect(page.getByText("No sources found in this category.")).toBeVisible();

    // Nothing is read twice
    const texts = await (await request.get(`/api/studies/${study.id}/texts`)).json();
    expect(texts).toMatchObject({ withFile: 2, read: 2, toRead: 0, withoutFile: 1 });
    const again = await request.post(`/api/studies/${study.id}/texts/read`, { data: {} });
    expect(await again.json()).toEqual({ papers: 0 });

    // Switched off, the box filters by title again
    await page.getByRole("button", { name: "In the full texts" }).click();
    await expect(status(page)).toHaveCount(0);
    await box(page).fill("record");
    await expect(page.getByRole("row")).toHaveCount(2);
  });

  test("a PDF without text is named, and a new PDF in its place is read again", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, `Text Search Scans ${Date.now()}`);
    // A PDF whose page holds no letters at all: what a scan looks like to a program
    const scan = await addPaperWithPdf(request, study.id, "A Scanned Report", [""]);
    await addPaperWithPdf(request, study.id, "A Typed Report", [
      "A Typed Report",
      "This report mentions wombats in its text.",
    ]);

    await page.goto(`/studies/${study.id}/sources`);
    await page.getByRole("button", { name: "In the full texts" }).click();
    await expect(status(page)).toContainText("The search reads the text of 1 paper.", READ);
    const without = status(page).getByText("1 stored file holds no text that could be searched");
    await without.click();
    await expect(status(page)).toContainText(
      "A Scanned Report: The PDF is a scan: its pages are pictures, without text that could be searched.",
    );
    await box(page).fill("wombats");
    await expect(page.getByTestId("text-search-found")).toContainText("Found in 1 of 2 papers");

    // Somebody finds a copy with text. The page of the paper takes it in the scan's place
    await status(page).getByRole("link", { name: "A Scanned Report" }).click();
    await page.waitForURL(`**/sources/${scan.id}`);
    await expect(page.getByText("Its PDF holds no text")).toBeVisible();
    await expect(page.getByText("it takes the place of this one")).toBeVisible();
    await page.getByLabel("PDF of the paper").setInputFiles({
      name: "typed.pdf",
      mimeType: "application/pdf",
      buffer: tinyPdf(["A Scanned Report", "Typed at last: it is about wombats too."]),
    });
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByText("The PDF is stored")).toBeVisible();
    // The page no longer says of the new file what it knew of the old one
    await expect(page.getByText("Its PDF holds no text")).toHaveCount(0);

    await page.goto(`/studies/${study.id}/sources`);
    await page.getByRole("button", { name: "In the full texts" }).click();
    await expect(status(page)).toContainText("The search reads the text of 2 papers.", READ);
    await expect(status(page)).not.toContainText("holds no text");
    await box(page).fill("wombats");
    await expect(page.getByTestId("text-search-found")).toContainText("Found in 2 of 2 papers");
  });
});
