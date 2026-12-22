import { test, expect } from "@playwright/test";
import { addSourceViaAPI, createStudyViaAPI } from "./helpers";

test.describe("Snowballing", () => {
  test("goes round by round until nothing new is found", async ({ page, request }) => {
    const study = await createStudyViaAPI(request, "Snowballing Test");
    // The made-up models say yes to every question, so only a question that keeps a paper
    await request.post(`/api/studies/${study.id}/parameters`, {
      data: {
        inclusionCriteria: [{ criterion: "The agent plans over many steps", order: 0 }],
        exclusionCriteria: [],
      },
    });
    const include = async (sourceId: string) => {
      const response = await request.put(`/api/studies/${study.id}/sources/${sourceId}/decision`, {
        data: { status: "INCLUDED" },
      });
      expect(response.ok()).toBeTruthy();
    };
    for (const title of ["Neuro-Symbolic Planning Agents", "Language Agents With Task Networks"]) {
      const paper = await addSourceViaAPI(request, study.id, { title });
      await include(paper.id);
    }

    // The first round, from both papers
    await page.goto(`/studies/${study.id}/snowballing`);
    await page.getByRole("button", { name: "Look up 2 papers" }).click();
    const found = page.getByRole("list", { name: "Papers of the round" });
    // Both cite it, so it is listed once, and first
    await expect(found.getByRole("listitem").first()).toContainText(
      "Common Ground of Planning Agents",
      { timeout: 60_000 },
    );
    await expect(page.getByTestId("live-snowballing")).toHaveCount(0, { timeout: 60_000 });

    // A basic criterion, then a title
    await page.getByRole("button", { name: "Leave out German" }).click();
    await expect(page.getByRole("button", { name: "Left out (2)" })).toBeVisible();
    await page
      .getByRole("button", { name: "Leave out: Building on Neuro-Symbolic Planning Agents" })
      .click();
    await expect(page.getByRole("button", { name: "Left out (3)" })).toBeVisible();

    await page.getByRole("button", { name: "Take the 4 papers into the screening" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("heading", { name: "Screening Complete" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("4 papers of this round still to decide")).toBeVisible();

    // What is included in the end starts the second round, which finds nothing new
    const { data } = await (await request.get(`/api/studies/${study.id}`)).json();
    for (const source of data.sources) if (source.status === "PENDING") await include(source.id);
    await page.reload();
    await page.getByRole("button", { name: "Look up 4 papers" }).click();
    await expect(page.getByText(/the snowballing ends\s+here/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("round-1")).toContainText("57%");
    await expect(page.getByTestId("round-2")).toContainText("Round 2");

    // Who cites whom among the six papers
    await page.getByRole("button", { name: "Show the matrix" }).click();
    await expect(page.getByRole("table", { name: "Citation matrix" })).toContainText("X");
    const file = await request.get(`/api/studies/${study.id}/snowballing/matrix?format=tex`);
    expect(await file.text()).toContain("\\label{tab:citation-matrix}");
  });
});
