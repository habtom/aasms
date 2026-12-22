import { test, expect } from "@playwright/test";

test.describe("Study Lifecycle", () => {
  test("home page renders landing content", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByText("AI-Powered Systematic Mapping Studies"),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "View Studies" })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Create New Study" }),
    ).toBeVisible();
  });

  test("create a new study and verify it appears", async ({ page }) => {
    // Unique, so that the test can run again on the same database
    const title = `E2E Test Study ${Date.now()}`;

    // Navigate to create study page
    await page.goto("/studies/new");
    await expect(page.getByText("Create New Study")).toBeVisible();

    // Fill in the study form
    await page.getByPlaceholder("e.g., Microservices Architecture").fill(title);
    await page
      .getByPlaceholder("Describe the purpose and scope")
      .fill(`About ${title}`);
    await page
      .getByPlaceholder("Why is this study important")
      .fill("Testing the full workflow");

    // Add a research question
    await page.getByPlaceholder("Research question 1").fill(
      "What testing patterns exist for web applications?",
    );

    // Submit the form
    await page.getByRole("button", { name: "Create Study" }).click();

    // Should redirect to the study detail page
    await expect(page).toHaveURL(/\/studies\/[a-f0-9-]+$/);
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();

    // Navigate to studies list and verify the study appears
    await page.goto("/studies");
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await expect(page.getByText(`About ${title}`)).toBeVisible();
  });

  test("study detail page shows overview information", async ({
    page,
    request,
  }) => {
    // Create study via API for fast setup
    const response = await request.post("/api/studies", {
      data: {
        title: "Overview Test Study",
        description: "Testing overview display",
        status: "ACTIVE",
        motivation: "E2E test motivation",
        researchQuestions: [
          { question: "RQ1: What patterns are used?", order: 0 },
          { question: "RQ2: How are they evaluated?", order: 1 },
        ],
      },
    });
    const { data: study } = await response.json();

    // Navigate to study detail
    await page.goto(`/studies/${study.id}`);

    // Verify key content is displayed
    await expect(page.getByText("Overview Test Study")).toBeVisible();
    await expect(page.getByText("RQ1: What patterns are used?")).toBeVisible();
    await expect(
      page.getByText("RQ2: How are they evaluated?"),
    ).toBeVisible();

    // The steps say what is missing, and lead there
    await expect(page.getByTestId("step-plan")).toContainText("2 research questions, 0 criteria");
    await page.getByRole("link", { name: "Write the questions and criteria" }).click();
    await expect(page).toHaveURL(new RegExp(`/studies/${study.id}/parameters`));
  });
});
