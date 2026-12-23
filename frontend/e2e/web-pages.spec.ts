import { expect, test, type Page } from "@playwright/test";
import { createStudyViaAPI } from "./helpers";

/**
 * Web pages by their address. In the test mode the python service reads a made-up internet:
 * blog.example.org has an article at every address, a report that names its PDF under
 * /report/, and pages under /private/ that its robots.txt closes to programs.
 */
const read = (page: Page) => page.getByTestId("page-read");

async function openForm(page: Page, studyId: string, address: string) {
  await page.goto(`/studies/${studyId}/sources/add`);
  await page.getByText("Add URL").click();
  await page.getByLabel("URL *").fill(address);
  await page.getByRole("button", { name: "Fetch Metadata" }).click();
}

const sourcesOf = async (request: Parameters<typeof createStudyViaAPI>[0], studyId: string) =>
  (await (await request.get(`/api/studies/${studyId}`)).json()).data.sources;

test.describe("Web pages", () => {
  test("a page is added by its address, with what it says of itself and its text", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, `Web Pages ${Date.now()}`);
    await openForm(page, study.id, "https://blog.example.org/hybrid-planning-notes");
    await expect(read(page)).toContainText(
      "Read from the page: its title, its authors, its date, the site and a description.",
    );
    await expect(read(page)).toContainText("They stand in the tags for social sites.");
    await expect(read(page)).toContainText("It is stored when you add the source.");
    await expect(page.getByLabel("Title *")).toHaveValue("Hybrid Planning Notes");
    await expect(page.getByLabel("Website/Blog Name")).toHaveValue("The Example Blog");
    await expect(page.getByLabel("Publication/Post Date")).toHaveValue("2025-03-14");
    await expect(page.getByLabel("Abstract/Summary")).toHaveValue(
      "Notes on hybrid planning notes, from a team that tried it.",
    );

    // What a person typed stays when the page is read once more
    await page.getByLabel("Title *").fill("Notes on Hybrid Planning");
    await page.getByRole("button", { name: "Fetch Metadata" }).click();
    await expect(read(page)).toContainText("Read from the page");
    await expect(page.getByLabel("Title *")).toHaveValue("Notes on Hybrid Planning");

    await page.getByRole("button", { name: "Add Source" }).click();
    await page.waitForURL(`**/studies/${study.id}/sources`);
    const [source] = await sourcesOf(request, study.id);
    expect(source).toMatchObject({
      title: "Notes on Hybrid Planning",
      authors: ["Ada Example"],
      originalUrl: "https://blog.example.org/hybrid-planning-notes",
      hasPdf: false,
    });
    expect(source.storagePath).toMatch(/\.html$/);
    expect(source.metadataExtension.pageText).toMatchObject({ by: "tool" });

    // The page as it was stored: the article, without what surrounds it, and nothing that runs
    const stored = await request.get(`/api/studies/${study.id}/sources/${source.id}/content`);
    const html = await stored.text();
    expect(html).toContain("classical PDDL solver");
    expect(html).not.toContain("Subscribe to our newsletter");
    expect(html).not.toContain("<script");

    await page.goto(`/studies/${study.id}/sources/${source.id}`);
    await page.getByText("Archived Content").click();
    const frame = page.frameLocator('iframe[title="The page as it was stored"]');
    await expect(frame.getByText("classical PDDL solver")).toBeVisible();
    await expect(page.getByTestId("page-text")).toHaveCount(0);
  });

  test("a page that programs may not read is added without its text, and says why", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, `Closed Pages ${Date.now()}`);
    await openForm(page, study.id, "https://blog.example.org/private/draft");
    await expect(read(page)).toContainText("The page was not read.");
    await expect(read(page)).toContainText(
      "blog.example.org asks programs not to read this page (its robots.txt).",
    );
    await expect(read(page)).toContainText("Chrome extension");
    await page.getByLabel("Title *").fill("A Draft on Plans");
    await page.getByRole("button", { name: "Add Source" }).click();
    await expect(page.getByText("The source is added, without the text of its page")).toBeVisible();
    await expect(page.getByText("asks programs not to read this page")).toBeVisible();
    await page.getByRole("button", { name: "Go on" }).click();
    await page.waitForURL(`**/studies/${study.id}/sources`);
    const [source] = await sourcesOf(request, study.id);
    expect(source).toMatchObject({ title: "A Draft on Plans", storagePath: null });
  });

  test("the PDF that a page names is stored as the PDF of the source", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, `Report Pages ${Date.now()}`);
    await openForm(page, study.id, "https://blog.example.org/report/plans-of-agents");
    await expect(read(page)).toContainText("Read from the page: its title, its authors, its date");
    await expect(read(page)).toContainText("They stand in the tags for Google Scholar");
    await expect(read(page)).toContainText(
      "The address gives a PDF of 1 page (https://repository.example.org/plans-of-agents.pdf).",
    );
    await expect(page.getByLabel("Title *")).toHaveValue("Plans Of Agents");
    await page.getByRole("button", { name: "Add Source" }).click();
    await page.waitForURL(`**/studies/${study.id}/sources`);
    const [source] = await sourcesOf(request, study.id);
    expect(source).toMatchObject({
      title: "Plans Of Agents",
      type: "PDF",
      hasPdf: true,
      originalUrl: "https://blog.example.org/report/plans-of-agents",
    });
    expect(source.metadataExtension.pdfRetrieval).toMatchObject({
      status: "retrieved",
      provider: "own-page",
      url: "https://repository.example.org/plans-of-agents.pdf",
    });
  });

  test("a page that was added without its text is read later", async ({ page, request }) => {
    const study = await createStudyViaAPI(request, `Pages Later ${Date.now()}`);
    const added = await request.post(`/api/studies/${study.id}/sources/add`, {
      multipart: {
        metadata: JSON.stringify({
          sourceType: "url",
          sourceCategory: "GREY",
          title: "Long Plans",
          url: "https://blog.example.org/long-plans",
        }),
      },
    });
    const { data: source } = await added.json();
    expect(source.storagePath).toBeNull();

    await page.goto(`/studies/${study.id}/sources/${source.id}`);
    const card = page.getByTestId("page-text");
    await expect(card).toContainText("The text of this page is not stored");
    await card.getByRole("button", { name: "Read the page" }).click();
    await expect(card).toHaveCount(0, { timeout: 20_000 });
    await page.getByText("Archived Content").click();
    const frame = page.frameLocator('iframe[title="The page as it was stored"]');
    await expect(frame.getByRole("heading", { name: "Long Plans" })).toBeVisible();

    // What a screening may have read is not replaced
    const again = await request.post(`/api/studies/${study.id}/sources/${source.id}/read-page`);
    expect(again.status()).toBe(409);
  });
});
