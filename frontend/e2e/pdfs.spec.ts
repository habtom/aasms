import { expect, test, type Page } from "@playwright/test";
import { createStudyViaAPI, csvOf, studyWithKeptPapers, tinyPdf } from "./helpers";

const pdf = (name: string, ...lines: string[]) => ({
  name,
  mimeType: "application/pdf",
  buffer: tinyPdf(lines),
});

const there = (page: Page) => page.getByTestId("pdfs-there");

test.describe("The PDFs of the papers", () => {
  test("the free ones are found, and the others uploaded all at once", async ({
    page,
    request,
  }) => {
    const atIeee = { title: "Hierarchical Plans for Office Robots", doi: "10.1109/ICRA.2025.1" };
    const atAcm = { title: "Agents That Plan Ahead (free at ACM)", doi: "10.1145/1234567.1234568" };
    const nowhere = { title: "A Workshop Note on Search" };
    const study = await studyWithKeptPapers(request, "PDF Test", [
      { title: "Planning with Language Models (free copy)" },
      atIeee,
      atAcm,
      nowhere,
    ]);
    await page.goto(`/studies/${study.id}/sources`);
    await page.getByRole("tab", { name: "Needs PDF (4)" }).click();
    await page.getByRole("link", { name: "Get the PDFs" }).click();
    await expect(there(page)).toContainText("0 of 4 papers have their PDF.");

    await page.getByRole("button", { name: "Look for 4 PDFs" }).click();
    await expect(there(page)).toContainText("1 of 4 papers have their PDF: OpenAlex 1.", {
      timeout: 30_000,
    });
    await expect(page.getByRole("button", { name: "Look again" })).toBeVisible({ timeout: 15_000 });

    // The others are listed by library, with their pages
    const ieee = page.getByRole("region", { name: "IEEE Xplore" });
    await expect(ieee).toContainText(atIeee.title);
    await expect(ieee.getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      "https://doi.org/10.1109/icra.2025.1",
    );
    await expect(ieee.getByText("Free to read")).toBeHidden();
    await expect(page.getByRole("region", { name: "ACM Digital Library" })).toContainText(
      "Free to read",
    );
    const table = await request.get(`/api/studies/${study.id}/pdfs?download=1`);
    expect(await table.text()).toContain(atAcm.title);

    // What a person saved from the libraries, under names that say nothing
    const lookAhead = [
      "Agents That Look Ahead",
      `https://doi.org/${atAcm.doi}`,
      "Abstract. An agent that looks ahead makes fewer wrong turns.",
    ];
    await page.getByLabel("PDFs of the papers").setInputFiles([
      pdf("07_final.pdf", atIeee.title, "Abstract. Robots carry things from room to room."),
      pdf("3597503.pdf", ...lookAhead),
      pdf("3597503 (1).pdf", ...lookAhead),
      // Nothing but a running head: what is left of the text of a scan
      pdf("scan.pdf", "Proceedings of a Small Workshop"),
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a PDF") },
    ]);
    const row = (name: string) => page.getByTestId("uploaded-pdf").filter({ hasText: name });
    await expect(row("07_final.pdf")).toContainText(`${atIeee.title} by its title`);
    await expect(row("3597503.pdf")).toContainText(`${atAcm.title} by its DOI`);
    await expect(row("scan.pdf")).toContainText("None of the study's papers");
    await expect(page.getByTestId("uploaded-pdf")).toHaveCount(4);
    // Downloaded twice: a paper has one PDF
    await expect(page.getByText("Another of these files is taken for this paper.")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Store 2 PDFs" })).toBeEnabled();

    // One that the tool did not recognise
    await row("scan.pdf").getByLabel("Paper of scan.pdf").fill(nowhere.title);
    await expect(row("scan.pdf")).toContainText("chosen by you");
    await page.getByRole("button", { name: "Store 3 PDFs" }).click();
    await expect(page.getByText("3 PDFs stored")).toBeVisible();
    await expect(there(page)).toContainText(
      "4 of 4 papers have their PDF: Uploaded 3, OpenAlex 1.",
    );
    await expect(there(page)).toContainText(
      "every paper that passed title and abstract has its PDF",
    );

    await page.getByRole("link", { name: "Screen 4 full texts" }).click();
    await page.getByRole("button", { name: "Screen 4 full texts" }).click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    // The made-up models say yes to the exclusion criteria too
    await expect(page.getByRole("tab", { name: "Excluded (3)" })).toBeVisible({ timeout: 30_000 });

    // About the scan no model was asked: the paper is where it was, and says why
    const waiting = page.getByRole("row").filter({ hasText: nowhere.title });
    await expect(waiting).toContainText("Pending");
    await expect(waiting.getByText("PDF without text")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Screen \d+ full text/ })).toHaveCount(0);
    await expect(page.getByText("The PDF of 1 paper here holds no text.")).toBeVisible();
    await page.getByRole("link", { name: "See it" }).click();
    const without = page.getByTestId("pdfs-without-text");
    await expect(without).toContainText("1 stored PDF holds no text. No model is asked about it");
    await expect(without).toContainText(`${nowhere.title}: The PDF is a scan`);

    // A copy with text takes its place without another question, and is screened
    await page
      .getByLabel("PDFs of the papers")
      .setInputFiles([pdf("note.pdf", nowhere.title, "Search finds a plan where there is one.")]);
    await expect(row("note.pdf")).toContainText("this one takes its place");
    await page.getByRole("button", { name: "Store 1 PDF" }).click();
    await expect(without).toHaveCount(0);
    await page.getByRole("link", { name: "Screen 1 full text" }).click();
    await page.getByRole("button", { name: "Screen 1 full text" }).click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Excluded (4)" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("PDF without text")).toHaveCount(0);
  });

  test("the PDF of another paper is asked about before it is stored", async ({ page, request }) => {
    const title = "Hierarchical Plans for Office Robots";
    const study = await studyWithKeptPapers(request, "Wrong PDF Test", [
      { title, doi: "10.1109/ICRA.2025.1" },
    ]);
    await page.goto(`/studies/${study.id}/sources/${study.ids[title]}`);
    await expect(page.getByRole("link", { name: "Get it: IEEE Xplore" })).toBeVisible();
    await page
      .getByLabel("PDF of the paper")
      .setInputFiles(
        pdf(
          "paper.pdf",
          "Traffic Lights That Learn",
          "Abstract. We let the traffic lights of a town learn from each other when to change.",
        ),
      );
    await page.getByRole("button", { name: "Upload and screen" }).click();
    const doubt = page.getByRole("alert").filter({ hasText: "does not look like the paper" });
    await expect(doubt).toContainText("Traffic Lights That Learn");
    await expect(page.getByText("Its full text is missing")).toBeVisible();

    await doubt.getByRole("button", { name: "It is the right one" }).click();
    await expect(page.getByText("Its full text is missing")).toBeHidden({ timeout: 30_000 });
  });

  test("an import has the server look for the PDFs of the papers that passed", async ({
    page,
    request,
  }) => {
    const study = await createStudyViaAPI(request, "Import PDF Test");
    // The made-up models say yes to every criterion
    await request.post(`/api/studies/${study.id}/parameters`, {
      data: { inclusionCriteria: [{ criterion: "Must plan", order: 0 }], exclusionCriteria: [] },
    });
    await page.goto(`/studies/${study.id}/sources/add`);
    await page.getByText("Bulk Upload").click();
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: /plain CSV/ }).click();
    await page
      .locator('input[type="file"]')
      .setInputFiles(csvOf([{ title: "Planning Twice (free copy)" }, { title: "Planning Once" }]));
    await page.getByRole("button", { name: /Preview Sources/ }).click();
    await expect(page.getByLabel(/Fetch PDFs automatically/)).toBeChecked();
    await page.getByRole("button", { name: "Start Import" }).click();
    await page.getByRole("button", { name: "Screen now" }).click();
    await expect(
      page.getByText("Free PDFs of the 2 papers that passed are looked for in the background."),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByRole("link", { name: "Get the PDFs" }).click();
    await expect(there(page)).toContainText("1 of 2 papers have their PDF: OpenAlex 1.", {
      timeout: 30_000,
    });
  });
});
