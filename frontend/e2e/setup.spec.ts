import { expect, test } from "@playwright/test";

test("the setup check says what is missing, and where a setting goes", async ({ page }) => {
  await page.goto("/setup");
  await expect(page.getByText("Free PDFs", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/To find more free PDFs, set OA_CONTACT_EMAIL/)).toBeVisible();
  await expect(page.getByText(/is a text file in the folder of the tool/)).toBeVisible();
});
