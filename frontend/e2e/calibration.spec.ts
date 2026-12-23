import { test, expect, type Page } from "@playwright/test";
import path from "path";

/**
 * A calibration from start to end, as a team runs it: a study with criteria, a pilot file
 * imported and screened, compared with a person's decisions, screened again with another
 * wording, the papers read in the app by two people. The fake models of the test mode
 * answer "yes" to everything, so the outcomes are known: papers screened with an
 * inclusion criterion alone are kept, and with an exclusion criterion added all are out.
 */
test.describe.serial("Calibration", () => {
  const fixture = (name: string) => path.join(__dirname, "fixtures", name);
  let study: string;

  const saveCriteria = async (page: Page) => {
    await page.getByRole("button", { name: /Save Selection Criteria/ }).click();
    await expect(page.getByText("Saved!")).toBeVisible();
  };

  test("creates the study and its criteria", async ({ page }) => {
    await page.goto("/studies/new");
    await page.getByPlaceholder("e.g., Microservices Architecture").fill("Browser pilot");
    await page.getByPlaceholder("Research question 1").fill("How do agents plan long tasks?");
    await page.getByRole("button", { name: "Create Study" }).click();
    await expect(page).toHaveURL(/\/studies\/[a-f0-9-]+$/);
    study = new URL(page.url()).pathname;

    await page.goto(`${study}/parameters?tab=criteria`);
    await page.getByRole("button", { name: /Add Inclusion Criterion/ }).click();
    await page
      .getByPlaceholder(/inclusion criterion/i)
      .last()
      .fill('The paper is about an agent that "plans" tasks.');
    await saveCriteria(page);
  });

  test("imports the pilot file and screens it after showing the cost", async ({ page }) => {
    // Through the empty list, which must not come back from memory after the import
    await page.goto(`${study}/sources`);
    await expect(page.getByRole("tab", { name: /^All/ })).toContainText("(0)");
    await page.getByRole("link", { name: "Add Source" }).click();
    await page.getByText("Bulk Upload").click();
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: /SCOPUS/i }).click();
    await page.locator('input[type="file"]').setInputFiles(fixture("pilot.csv"));
    await page.getByRole("button", { name: /Preview Sources/ }).click();
    await expect(page.getByText(/Successfully parsed 4 sources/)).toBeVisible();
    await page.getByLabel(/Fetch PDFs automatically/).uncheck();
    await page.getByRole("button", { name: "Start Import" }).click();
    await expect(page.getByText(/Screen their titles and abstracts now/)).toBeVisible({
      timeout: 30_000,
    });
    // The criterion as it was saved, to be seen before anything is spent
    await expect(page.getByTestId("asked")).toContainText("I1");
    await expect(page.getByTestId("asked")).toContainText('an agent that "plans" tasks');
    await page.getByRole("button", { name: "Screen now" }).click();
    await expect(page.getByText("Import Complete!")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("outcome-kept")).toContainText("4");
    await expect(page.getByTestId("outcome-to-review")).toContainText("0");
    // Said once is enough: no card repeats it over the next page
    await page.getByRole("link", { name: "Screening", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Screening runs" })).toBeVisible();
    await expect(page.getByText("Import Complete")).toHaveCount(0);
    await page.getByRole("link", { name: "Sources", exact: true }).click();
    await expect(page.getByText("A planner that repairs its own plans")).toBeVisible();
  });

  test("keeps what each model wrote, beside the vote that was read from it", async ({ page }) => {
    await page.goto(`${study}/sources`);
    await page.getByText("A planner that repairs its own plans").click();
    await expect(page.getByTestId("plain-verdict")).toBeVisible();
    await page.getByRole("button", { name: "Show Criteria Details" }).click();
    await page.getByText('an agent that "plans" tasks').first().click();
    await page.getByRole("button", { name: "The reply as it came" }).first().click();
    const reply = page.getByTestId("reply-as-it-came").first();
    await expect(reply).toContainText('"answer": "yes"');
    expect(JSON.parse((await reply.textContent()) ?? "")).toMatchObject({ answer: "yes" });

    // And in the file of the votes: four papers, one criterion, three models
    const votes = await (await page.request.get(`/api${study}/sources/export/votes`)).text();
    const [head, ...rows] = votes
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(head.endsWith('"answered_by","reply"')).toBe(true);
    expect(rows).toHaveLength(12);
    for (const row of rows) expect(row).toContain('""answer"": ""yes""');
  });

  test("compares the screening with a person", async ({ page }) => {
    await page.goto(`${study}/screening`);
    await page.getByLabel("Decisions (CSV)").setInputFiles(fixture("pilot-decisions.csv"));
    await page.getByLabel("Whose decisions").fill("Marc");
    await page.getByRole("button", { name: "Upload" }).first().click();
    await expect(page.getByText(/Saved 4 decisions of Marc/)).toBeVisible();
    // Everything kept: nothing lost, and the one exclusion passed on
    await expect(page.getByText("3 of 3 papers Marc passed on")).toBeVisible();
    await expect(page.getByText("Marc excluded, the tool passed on (1)")).toBeVisible();

    const difference = page.getByTestId("difference");
    await difference.getByText("Predicting the weather with neural networks").click();
    await expect(difference.getByText("A neural network predicts rain")).toBeVisible();
    await difference.getByLabel("Why they differ").click();
    await page.getByRole("option", { name: "The tool was wrong" }).click();
    await expect(page.getByText(/the tool was wrong: 1/)).toBeVisible();
  });

  test("fixes the set-up of the run that was measured", async ({ page }) => {
    await page.goto(`${study}/screening`);
    const card = page.getByTestId("fixed-setup");
    await expect(card).toContainText("No set-up is fixed.");
    await page.getByRole("button", { name: "Fix this set-up" }).click();
    await expect(card).toContainText(/The set-up of the run of .* is fixed/);
    await expect(card).toContainText("A screening started now would screen the same way.");
    await expect(page.getByTestId("run-setup").first()).toContainText("Fixed set-up");
    await expect(page.getByRole("button", { name: "Fix this set-up" })).toHaveCount(0);
  });

  test("screens again with other criteria and compares the runs", async ({ page }) => {
    await page.goto(`${study}/parameters?tab=criteria`);
    await page.getByRole("button", { name: /Add Exclusion Criterion/ }).click();
    await page
      .getByPlaceholder(/exclusion criterion/i)
      .last()
      .fill("The document is an editorial.");
    await saveCriteria(page);
    await expect(page.getByText(/they keep those verdicts/)).toBeVisible();

    await page.goto(`${study}/screening`);
    await expect(page.getByText(/criteria have changed since/)).toBeVisible();
    // The set-up is fixed, and with a criterion more a screening would no longer be the same
    const card = page.getByTestId("fixed-setup");
    await expect(card).toContainText("A screening started now would differ:");
    await expect(card).toContainText("Exclusion criteria: now 1, fixed 0");
    await page.getByRole("button", { name: "Screen again" }).click();
    const note = page.getByTestId("setup-note");
    await expect(note).toContainText("This screening would differ from the set-up fixed");
    await expect(note).toContainText(
      "Criterion E1: now \u201cThe document is an editorial.\u201d, fixed not there",
    );
    // It starts only after a yes
    const start = page.getByRole("button", { name: "Start" });
    await expect(start).toBeDisabled();
    await page.getByLabel("Screen with this other set-up all the same").check();
    await start.click();
    await expect(page.getByRole("heading", { name: "Screening Complete" })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole("button", { name: "Dismiss" }).click();
    // On record: the new run differs, the one that was measured is the fixed one
    const marks = page.getByTestId("run-setup");
    await expect(marks.first()).toContainText("Differs from the fixed set-up (2)");
    await expect(marks.last()).toContainText("Fixed set-up");
    await expect(page.getByText("0 of 3 papers Marc passed on")).toBeVisible();
    await expect(page.getByText("Marc passed on, the tool excluded (3)")).toBeVisible();

    // The first run is still there, with its own figures
    await expect(page.getByRole("heading", { name: "By run" })).toBeVisible();
    await page.getByRole("button", { name: "Show this run" }).last().click();
    await expect(page.getByText("3 of 3 papers Marc passed on")).toBeVisible();

    const report = await page.request.get(`/api${study}/evaluation?rater=Marc&report=1`);
    expect(await report.text()).toContain("# Screening compared with Marc: Browser pilot");
  });

  test("another study takes the fixed set-up over, before its first screening", async ({
    page,
    request,
  }) => {
    // The study of the update: the same question, and a criterion typed with a slip
    const created = await request.post("/api/studies", {
      data: {
        title: "Browser update",
        researchQuestions: [{ question: "How do agents plan long tasks?", order: 0 }],
      },
    });
    const update = `/studies/${(await created.json()).data.id}`;
    const criteria = (text: string) =>
      request.post(`/api${update}/parameters`, {
        data: { inclusionCriteria: [{ criterion: text, order: 0 }] },
      });
    await criteria("The paper is about an agent that plans tasks.");

    await page.goto(`${update}/screening`);
    const card = page.getByTestId("fixed-setup");
    const offered = card.getByRole("listitem").filter({ hasText: "Browser pilot" }).first();
    await expect(offered).toContainText("prompts ");
    await offered.getByRole("button", { name: "Take it for this study" }).click();
    await expect(card).toContainText("The set-up of the study \u201cBrowser pilot\u201d is fixed");
    // The quotes around a word are missing: not the criterion that was measured
    await expect(card).toContainText("A screening started now would differ:");
    await expect(card).toContainText(
      "Criterion I1: now \u201cThe paper is about an agent that plans tasks.\u201d",
    );
    await criteria('The paper is about an agent that "plans" tasks.');
    await page.reload();
    await expect(card).toContainText("A screening started now would screen the same way.");
  });

  test("two people read the papers and are compared", async ({ page }) => {
    const read = async (who: string, keys: string[]) => {
      await page.goto(`${study}/read`);
      await page.getByLabel("Your name").fill(who);
      await page.getByRole("button", { name: `Start as ${who}` }).click();
      for (const [i, key] of keys.entries()) {
        await expect(page.getByText(`${i} of 4 decided`)).toBeVisible();
        await expect(page.locator("h3").first()).toBeVisible();
        await page.keyboard.press(key);
      }
      await expect(page.getByText("All 4 papers have a decision")).toBeVisible();
    };
    await page.goto(`${study}/read`);
    await page.getByRole("button", { name: "Set of all 4 papers" }).click();
    await expect(page.getByText(/4 of 4 papers, seed/)).toBeVisible();
    await read("Ada", ["i", "u", "1", "i"]);
    await read("Bob", ["i", "2", "1", "i"]);

    await page.goto(`${study}/read`);
    await page.getByLabel("First person").click();
    await page.getByRole("option", { name: /Ada/ }).click();
    await page.getByLabel("Second person").click();
    await page.getByRole("option", { name: /Bob/ }).click();
    await expect(page.getByText("4 papers, the same answer on 3 (75.0%)")).toBeVisible();
    await expect(page.getByText("3 go on, 1 out")).toBeVisible();
    await page.getByRole("button", { name: "Apply to the papers" }).click();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("3 papers go on, 1 are out")).toBeVisible();

    await page.goto(`${study}/sources?filter=excluded`);
    await expect(page.getByRole("tab", { name: /Excluded/ })).toContainText("(1)");
  });
});
