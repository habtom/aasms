import { existsSync } from "fs";
import path from "path";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { studyWithKeptPapers, tinyPdf } from "./helpers";

// What the test uses of the browser's interface for extensions
declare const chrome: { tabs: { query(of: object): Promise<{ id?: number; url?: string }[]> } };

/**
 * The Chrome extension on pages built like those of the libraries. Chrome itself no longer
 * loads an extension from a folder, but Chromium does: Playwright's own, or E2E_CHROMIUM.
 * Named by its path, since otherwise the browser of the other tests (E2E_CHROME) is taken.
 */
const EXTENSION = path.resolve(__dirname, "../../chrome-extension");
const CHROMIUM = process.env.E2E_CHROMIUM ?? chromium.executablePath();

const ROBOTS = { title: "Hierarchical Plans for Office Robots", doi: "10.1109/ICRA.2025.1" };
const AGENTS = { title: "Agents That Plan Ahead", doi: "10.1145/1234567.1234568" };
const REPORT = { title: "A Report on the Long Plans of Household Robots" };
const ELSEWHERE = { title: "Plans Behind a Wall", doi: "10.1109/ICRA.2025.2" };
const UNKNOWN = { title: "Long Horizons in a Warehouse of Robots" };
const SHOWN = { title: "Plans for Kitchens That Change" };

const html = (body: string) => ({ contentType: "text/html", body: `<!doctype html>${body}` });
const pdf = (title: string) => ({
  contentType: "application/pdf",
  body: tinyPdf([
    title,
    "Abstract. An agent makes a plan of many steps and keeps to it in a house.",
  ]),
});
const ieee = (number: number, { title, doi }: { title: string; doi: string }) =>
  html(`<title>${title} | IEEE Conference Publication | IEEE Xplore</title><script>
    var xplGlobal = { document: {} };
    xplGlobal.document.metadata=${JSON.stringify({
      displayDocTitle: title,
      doi,
      authors: [{ name: "Ada Lovelace" }, { name: "Grace Hopper" }],
      publicationTitle: "2025 IEEE International Conference on Robotics and Automation (ICRA)",
      pdfUrl: `/stamp/stamp.jsp?tp=&arnumber=${number}`,
    })};
  </script><h1 class="document-title">${title}</h1>`);
// IEEE puts the PDF into a frame, and the page around it may send the reader elsewhere
const stamp = (number: number) =>
  html(`<script>if (!document.cookie) window.location = "/Xplore/pdf-cookie-check.html";</script>
    <iframe src="/stampPDF/getPDF.jsp?tp=&amp;arnumber=${number}&amp;ref=x"></iframe>`);

const PAGES: Record<string, ReturnType<typeof html> | ReturnType<typeof pdf>> = {
  "ieeexplore.ieee.org/document/1": ieee(1, ROBOTS),
  "ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=1": stamp(1),
  "ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=1&ref=x": pdf(ROBOTS.title),
  "ieeexplore.ieee.org/Xplore/pdf-cookie-check.html": html("<p>Cookies, please</p>"),
  // Opened through a library, where nobody has signed in
  "ieeexplore-ieee-org.library.example.edu/document/2": ieee(2, ELSEWHERE),
  "ieeexplore-ieee-org.library.example.edu/stamp/stamp.jsp?tp=&arnumber=2":
    html("<h1>Sign in</h1>"),
  [`dl.acm.org/doi/${AGENTS.doi}`]: html(`<title>${AGENTS.title}</title>
    <a href="https://doi.org/10.1145/9999999.9999999">Another paper</a>
    <h1 property="name">${AGENTS.title}</h1>
    <a aria-label="View PDF" href="/doi/epdf/${AGENTS.doi}">View PDF</a>`),
  [`dl.acm.org/doi/epdf/${AGENTS.doi}`]: html("<p>A reader</p>"),
  [`dl.acm.org/doi/pdf/${AGENTS.doi}`]: pdf("Traffic Lights That Learn from Each Other"),
  "repository.example.org/files/42.pdf": pdf(REPORT.title),
  "journal.example.org/7": html(`<title>A journal</title>
    <meta name="citation_title" content="Search Trees for Agents in Large Warehouses">
    <meta name="citation_author" content="Lovelace, Ada"><meta name="citation_doi" content="10.1000/7">
    <meta name="citation_pdf_url" content="/7.pdf">`),
  "journal.example.org/7.pdf": pdf("Search Trees for Agents in Large Warehouses"),
  "reports.example.org/files/long-horizons.pdf": pdf(UNKNOWN.title),
  // An address of a PDF need not end in .pdf
  "preprints.example.org/pdf/2401.01234": pdf(REPORT.title),
  // A page that shows its PDF in itself
  "lab.example.org/reports/7": html(`<title>Report 7</title><h1>${SHOWN.title}</h1>
    <embed type="application/pdf" src="/files/kitchens.pdf" width="100%" height="600">`),
  "lab.example.org/files/kitchens.pdf": pdf(SHOWN.title),
};

test.describe("The Chrome extension", () => {
  test.skip(!existsSync(CHROMIUM), "needs Chromium: npx playwright install chromium");
  test.skip(
    ({ baseURL }) => baseURL !== "http://localhost:3000",
    "the extension knows the app at http://localhost:3000 only",
  );

  let context: BrowserContext;
  test.beforeEach(async () => {
    context = await chromium.launchPersistentContext("", {
      executablePath: CHROMIUM,
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    await context.route(/^https:/, (route) => {
      const page = PAGES[route.request().url().replace("https://", "")];
      return page ? route.fulfill(page) : route.fulfill({ status: 404, ...html("Not found") });
    });
  });
  test.afterEach(() => context.close());

  /** Clicks the extension on a page: its window, opened in a tab of its own. */
  async function clickOn(address: string): Promise<Page> {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const page = await context.newPage();
    await page.goto(address);
    const tab = await worker.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({});
      return tabs.find((t) => t.url === url)?.id;
    }, address);
    expect(tab).toBeTruthy();
    const window = await context.newPage();
    await window.goto(worker.url().replace(/background\/.*/, `popup/popup.html?tab=${tab}`));
    return window;
  }

  test("attaches the PDFs that a study is missing", async ({ request }) => {
    const title = `Extension Test ${Date.now()}`;
    const study = await studyWithKeptPapers(request, title, [ROBOTS, AGENTS, REPORT, ELSEWHERE]);
    const hasPdf = async (paper: { title: string }) => {
      const answer = await request.get(
        `/api/studies/${study.id}/sources/${study.ids[paper.title]}`,
      );
      return (await answer.json()).data.hasPdf;
    };

    // At IEEE: the frame leads to the PDF, not the script around it
    let window = await clickOn("https://ieeexplore.ieee.org/document/1");
    await expect(window.getByRole("heading", { name: ROBOTS.title })).toBeVisible();
    await window.getByLabel("Study").selectOption({ label: title });
    await expect(window.getByRole("status")).toHaveText("In this study, without its PDF.");
    await window.getByRole("button", { name: "Attach the PDF" }).click();
    await expect(window.getByRole("status")).toHaveText("The PDF is stored.");
    expect(await hasPdf(ROBOTS)).toBe(true);
    const opened = context.waitForEvent("page");
    await window.getByRole("link", { name: "3 PDFs are still missing: open the list" }).click();
    const list = await opened;
    await expect(list.getByTestId("pdfs-there")).toContainText("1 of 4 papers have their PDF", {
      timeout: 30_000,
    });

    // The study is remembered, and a paper with its PDF needs nothing
    window = await clickOn("https://ieeexplore.ieee.org/document/1");
    await expect(window.getByRole("status")).toHaveText("In this study, with its PDF.");
    await expect(window.getByRole("button")).toHaveCount(0);

    // At ACM: by the DOI of the page, not that of the first link. The PDF is another paper's
    window = await clickOn(`https://dl.acm.org/doi/${AGENTS.doi}`);
    await window.getByRole("button", { name: "Attach the PDF" }).click();
    await expect(window.getByRole("status")).toContainText("does not look like the paper");
    expect(await hasPdf(AGENTS)).toBe(false);
    await window.getByRole("button", { name: "Attach it anyway" }).click();
    await expect(window.getByRole("status")).toHaveText("The PDF is stored.");
    expect(await hasPdf(AGENTS)).toBe(true);

    // Through a library, before signing in there
    window = await clickOn("https://ieeexplore-ieee-org.library.example.edu/document/2");
    await window.getByRole("button", { name: "Attach the PDF" }).click();
    await expect(window.getByRole("status")).toContainText("Sign in there through your library");
    expect(await hasPdf(ELSEWHERE)).toBe(false);

    // A paper that the study does not have, in a library that the extension has no reader for
    window = await clickOn("https://journal.example.org/7");
    await expect(window.getByRole("status")).toHaveText("Not in this study yet.");
    await window.getByRole("button", { name: "Add to the study" }).click();
    await expect(window.getByRole("status")).toHaveText("Added, with its PDF.");
    const { data } = await (await request.get(`/api/studies/${study.id}`)).json();
    expect(data.sources).toHaveLength(5);
    expect(data.sources.find((s: { doi: string }) => s.doi === "10.1000/7")).toMatchObject({
      type: "PDF",
      hasPdf: true,
      authors: ["Lovelace, Ada"],
    });
  });

  test("knows the paper of a PDF that is open in the browser", async ({ request }) => {
    const title = `Open PDF Test ${Date.now()}`;
    const study = await studyWithKeptPapers(request, title, [REPORT]);
    const window = await clickOn("https://repository.example.org/files/42.pdf");
    await window.getByLabel("Study").selectOption({ label: title });
    await expect(window.getByRole("heading", { name: REPORT.title })).toBeVisible();
    await expect(window.getByRole("status")).toContainText("a paper of the study, by its title");
    await window.getByRole("button", { name: "Attach the PDF" }).click();
    await expect(window.getByRole("status")).toHaveText("The PDF is stored.");
    const answer = await request.get(`/api/studies/${study.id}/pdfs`);
    expect(await answer.json()).toMatchObject({ there: [{ from: "Uploaded", papers: 1 }] });
  });

  test("knows a PDF whose address does not end in .pdf", async ({ request }) => {
    const title = `Open PDF Without Ending ${Date.now()}`;
    const study = await studyWithKeptPapers(request, title, [REPORT]);
    const window = await clickOn("https://preprints.example.org/pdf/2401.01234");
    await window.getByLabel("Study").selectOption({ label: title });
    await expect(window.getByRole("heading", { name: REPORT.title })).toBeVisible();
    await window.getByRole("button", { name: "Attach the PDF" }).click();
    await expect(window.getByRole("status")).toHaveText("The PDF is stored.");
    const answer = await request.get(`/api/studies/${study.id}/pdfs`);
    expect(await answer.json()).toMatchObject({ there: [{ from: "Uploaded", papers: 1 }] });
  });

  test("adds a PDF that is open in the browser and is none of the study's papers", async ({
    request,
  }) => {
    const title = `Add Open PDF ${Date.now()}`;
    const study = await studyWithKeptPapers(request, title, [REPORT]);
    const address = "https://reports.example.org/files/long-horizons.pdf";
    const window = await clickOn(address);
    await window.getByLabel("Study").selectOption({ label: title });
    // The test's PDF is set in one size of letters, so all of its first lines are its heading
    await expect(window.getByRole("status")).toContainText(
      `This PDF is none of the study's papers. It begins: “${UNKNOWN.title}`,
    );
    await window.getByRole("button", { name: "Add to the study" }).click();
    await expect(window.getByRole("status")).toContainText("Added, with its PDF.");
    await expect(window.getByRole("button")).toHaveCount(0);
    const { data } = await (await request.get(`/api/studies/${study.id}`)).json();
    expect(data.sources).toHaveLength(2);
    const added = data.sources.find((s: { title: string }) => s.title.startsWith(UNKNOWN.title));
    expect(added).toMatchObject({ type: "PDF", hasPdf: true, originalUrl: address });

    // Clicked again, it is known as a paper of the study
    const again = await clickOn(address);
    await expect(again.getByRole("status")).toHaveText("In this study, with its PDF.");
  });

  test("takes the PDF that a page shows in itself", async ({ request }) => {
    const title = `Embedded PDF ${Date.now()}`;
    const study = await studyWithKeptPapers(request, title, [REPORT]);
    const window = await clickOn("https://lab.example.org/reports/7");
    await window.getByLabel("Study").selectOption({ label: title });
    await expect(window.getByRole("status")).toHaveText("Not in this study yet.");
    await window.getByRole("button", { name: "Add to the study" }).click();
    await expect(window.getByRole("status")).toHaveText("Added, with its PDF.");
    const { data } = await (await request.get(`/api/studies/${study.id}`)).json();
    expect(data.sources.find((s: { title: string }) => s.title === SHOWN.title)).toMatchObject({
      type: "PDF",
      hasPdf: true,
    });
  });
});
