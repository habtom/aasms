import { expect, test } from "@playwright/test";
import { createStudyViaAPI, createStudyWithCriteria } from "./helpers";

test.describe("When something fails", () => {
  test("a study or page that does not exist is named as such", async ({ page }) => {
    await page.goto("/studies/no-such-study");
    await expect(page.getByRole("heading", { name: "This study does not exist" })).toBeVisible();
    await page.goto("/no/such/page");
    await expect(
      page.getByRole("heading", { name: "There is no page at this address" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "All studies" }).click();
    await expect(page.getByRole("heading", { name: "Studies", exact: true })).toBeVisible();
  });

  test("what could not be loaded is said until it is there", async ({ page, request }) => {
    const study = await createStudyViaAPI(request, "Failing Test");
    const runs = `**/api/studies/${study.id}/screening-runs`;
    await page.route(runs, (route) => route.fulfill({ status: 500, json: { error: "No disk" } }));
    await page.goto(`/studies/${study.id}/screening`);
    const notice = page.getByText("Something on this page could not be loaded");
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("No disk")).toBeVisible();
    // Not the same as a study without runs
    await expect(page.getByText("No screening has run in this study yet.")).toBeHidden();

    await page.unroute(runs);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("No screening has run in this study yet.")).toBeVisible();
    await expect(notice).toBeHidden();
  });

  test("a screening that a provider cuts short says why, and goes on later", async ({
    page,
    request,
  }) => {
    const study = await createStudyWithCriteria(request, "Credit Test");
    await page.goto(`/studies/${study.id}/sources/add`);
    await page.getByText("Bulk Upload").click();
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: /plain CSV/ }).click();
    // The fake provider refuses this title the first time it is asked about it
    const refused = `Plans of run ${Date.now()} (no credit)`;
    const rows = ["Title,Abstract", "A planner,It plans", `${refused},It acts`, "Another,It asks"];
    await page.locator('input[type="file"]').setInputFiles({
      name: "papers.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(rows.join("\n")),
    });
    await page.getByRole("button", { name: /Preview Sources/ }).click();
    await page.getByLabel(/Fetch PDFs automatically/).uncheck();
    await page.getByRole("button", { name: "Start Import" }).click();
    await page.getByRole("button", { name: "Screen now" }).click();

    await expect(page.getByRole("heading", { name: "The screening stopped early" })).toBeVisible({
      timeout: 30_000,
    });
    const reason = page.getByText(/the account has no credit left \(made up\)/);
    await expect(reason.first()).toBeVisible();

    // The papers wait, with the reason, and can be screened as soon as it is solved
    await page.getByRole("button", { name: "Go to Sources" }).click();
    await expect(
      page.getByText(/not screened yet, because the last screening stopped/),
    ).toBeVisible();
    await expect(reason.first()).toBeVisible();
    await page.getByRole("button", { name: /Screen (it|them) now/ }).click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Screening Complete" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/not screened yet/)).toBeHidden();

    await page.goto(`/studies/${study.id}/screening`);
    const runs = page.getByRole("row").filter({ hasText: "Title and abstract" });
    await expect(runs.nth(0)).toContainText("Finished");
    await expect(runs.nth(1)).toContainText("Stopped");
    await expect(runs.nth(1)).toContainText("the account has no credit left");

    // The same when papers are screened once more, here with another wording
    await request.post(`/api/studies/${study.id}/parameters`, {
      data: { inclusionCriteria: [{ criterion: "Must plan", order: 0 }], exclusionCriteria: [] },
    });
    await page.reload();
    await page.getByRole("button", { name: "Screen again" }).click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByText(/still have the verdict of an earlier one/)).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "Dismiss" }).click();
    await page.getByRole("button", { name: /^Screen the other \d/ }).click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Screening Complete" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText(/still have the verdict of an earlier one/)).toBeHidden();
    await expect(runs).toHaveCount(4);
  });

  test("criteria are never lost to a slow page", async ({ page, request }) => {
    const study = await createStudyViaAPI(request, "Slow Test");
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => (answer = resolve));
    await page.route(`**/api/studies/${study.id}/parameters`, async (route) => {
      if (route.request().method() === "GET") await waiting;
      await route.continue();
    });
    await page.goto(`/studies/${study.id}/parameters?tab=criteria`);
    await expect(page.getByRole("heading", { name: "Study Parameters" })).toBeVisible();
    const add = page.getByRole("button", { name: "Add Inclusion Criterion" });
    await expect(add).toBeHidden();
    answer();
    await add.click();
    await page.getByPlaceholder("Enter inclusion criterion 1").fill("It plans");

    // Leaving asks first, and staying keeps the text
    await page.getByRole("link", { name: "Sources" }).click();
    await expect(page.getByText("You have unsaved changes")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Save Selection Criteria" }).click();
    await expect(page.getByText("Saved!")).toBeVisible();
    await page.reload();
    await expect(page.getByPlaceholder("Enter inclusion criterion 1")).toHaveValue("It plans");
  });

  test("a search in any database is logged, and an emptied field is cleared", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, "Search Log Test");
    await page.goto(`/studies/${study.id}/parameters?tab=search-protocol`);
    await page.getByRole("button", { name: "Add Search Protocol Entry" }).click();
    await page.getByRole("combobox", { name: "Database *" }).click();
    await page.getByRole("option", { name: "Other" }).click();
    await page.getByLabel("Name of the database").fill("CiteSeerX");
    await page.getByLabel("Search String *").fill("plan* AND agent*");
    await page.getByLabel("Total Results").fill("120");
    await page.getByRole("button", { name: "Create Entry" }).click();
    const row = page.getByRole("row", { name: /CiteSeerX/ });
    await expect(row).toContainText("120");

    await row.getByRole("button").first().click();
    await expect(page.getByLabel("Name of the database")).toHaveValue("CiteSeerX");
    await page.getByLabel("Total Results").fill("");
    await page.getByRole("button", { name: "Update Entry" }).click();
    await expect(row).not.toContainText("120");
  });
});
