import { test, expect } from "@playwright/test";
import {
  addKeptPaperWithPdf,
  addSourceViaAPI,
  createStudyViaAPI,
  createStudyWithCriteria,
} from "./helpers";

test.describe("Screening", () => {
  test("view source detail and see analysis results", async ({
    page,
    request,
  }) => {
    // Setup: create study with criteria and a source
    const study = await createStudyWithCriteria(request, "Screening Test Study");
    const source = await addSourceViaAPI(request, study.id, {
      title: "Test Paper on Software Testing",
      authors: ["Smith, J.", "Doe, A."],
      abstract:
        "This paper presents a systematic approach to software testing using modern techniques.",
      venue: "ICSE 2024",
      publicationDate: "2024-06-15",
    });

    // Navigate to the source detail page
    await page.goto(`/studies/${study.id}/sources/${source.id}`);

    // Verify source metadata is displayed
    await expect(
      page.getByText("Test Paper on Software Testing"),
    ).toBeVisible();
    await expect(page.getByText("Smith, J.")).toBeVisible();

    // A paper added by hand waits for a person to check its metadata
    await expect(page.getByText("Metadata to check").first()).toBeVisible();
  });

  test("source list shows sources with correct status", async ({
    page,
    request,
  }) => {
    const study = await createStudyWithCriteria(
      request,
      "Source List Status Test",
    );

    // Add multiple sources
    await addSourceViaAPI(request, study.id, {
      title: "Paper Alpha",
      abstract: "Research on topic alpha.",
    });
    await addSourceViaAPI(request, study.id, {
      title: "Paper Beta",
      abstract: "Research on topic beta.",
    });

    // Navigate to sources list
    await page.goto(`/studies/${study.id}/sources`);

    // Verify both sources appear
    await expect(page.getByText("Paper Alpha")).toBeVisible();
    await expect(page.getByText("Paper Beta")).toBeVisible();

    // Verify the "All" tab shows count
    await expect(page.getByRole("tab", { name: /All/ })).toBeVisible();
  });

  test("source table supports search filtering", async ({ page, request }) => {
    const study = await createStudyWithCriteria(request, "Search Filter Test");

    await addSourceViaAPI(request, study.id, {
      title: "Machine Learning Approaches",
      authors: ["Johnson, M."],
      abstract: "ML approaches to classification.",
    });
    await addSourceViaAPI(request, study.id, {
      title: "Software Architecture Patterns",
      authors: ["Williams, K."],
      abstract: "Architecture patterns review.",
    });

    await page.goto(`/studies/${study.id}/sources`);

    // Both should be visible initially
    await expect(page.getByText("Machine Learning Approaches")).toBeVisible();
    await expect(page.getByText("Software Architecture Patterns")).toBeVisible();

    // Search by title
    await page.getByPlaceholder("Search by title or author...").fill("Machine");
    await expect(page.getByText("Machine Learning Approaches")).toBeVisible();
    await expect(page.getByText("Software Architecture Patterns")).not.toBeVisible();

    // Clear and search by author
    await page.getByPlaceholder("Search by title or author...").fill("Williams");
    await expect(page.getByText("Software Architecture Patterns")).toBeVisible();
    await expect(page.getByText("Machine Learning Approaches")).not.toBeVisible();
  });

  test("source table renders sortable columns", async ({ page, request }) => {
    const study = await createStudyWithCriteria(request, "Table Columns Test");

    await addSourceViaAPI(request, study.id, {
      title: "Test Paper for Columns",
      authors: ["Author, A."],
      venue: "ICSE 2024",
      publicationDate: "2024-01-15",
      abstract: "Abstract.",
    });

    // The table leaves the authors out where there is no room for them
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`/studies/${study.id}/sources`);

    // Verify column headers are present
    await expect(page.getByRole("button", { name: /Title/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Authors/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Year/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Venue/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Status/ })).toBeVisible();
  });

  test("a person includes a paper, and the page says so", async ({ page, request }) => {
    const study = await createStudyWithCriteria(request, "Manual Decision Test");
    const source = await addSourceViaAPI(request, study.id, {
      title: "Paper for Manual Decision",
      abstract: "A paper that will be manually included.",
    });

    await page.goto(`/studies/${study.id}/sources/${source.id}`);
    await page.getByRole("button", { name: "Decide" }).click();
    await page.getByText("Include it").click();
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText(/A person set the status to Included/)).toBeVisible();
    await page.goto(`/studies/${study.id}/sources?filter=included`);
    await expect(page.getByText("Paper for Manual Decision")).toBeVisible();
  });

  test("kept papers are screened on their full text, also after the page is left", async ({
    page,
    request,
  }) => {
    // The made-up models say yes to every question, so only questions that keep a paper
    const study = await createStudyViaAPI(request, "Full Text Test");
    await request.post(`/api/studies/${study.id}/parameters`, {
      data: {
        inclusionCriteria: [{ criterion: "The agent plans over many steps", order: 0 }],
        exclusionCriteria: [],
      },
    });
    const paper = await addKeptPaperWithPdf(request, study.id, "Planning With Two Halves");

    await page.goto(`/studies/${study.id}/sources`);
    await page.getByRole("button", { name: "Batch Actions" }).click();
    await page.getByRole("menuitem", { name: "Screen the full texts (1)" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goto("/studies");

    await expect
      .poll(
        async () => {
          const response = await request.get(`/api/studies/${study.id}/sources/${paper.id}`);
          const { data } = await response.json();
          return [data.status, data.fullTextVerdict];
        },
        { timeout: 60_000 },
      )
      .toEqual(["INCLUDED", "INCLUDE"]);
    await page.goto(`/studies/${study.id}/sources?filter=included`);
    await expect(page.getByText("Planning With Two Halves")).toBeVisible();
  });
});
