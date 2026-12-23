import { expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Create a study via the API for fast test setup.
 */
export async function createStudyViaAPI(
  request: APIRequestContext,
  title: string = "Test Study",
  description: string = "A test study for E2E tests",
) {
  const response = await request.post(`/api/studies`, {
    data: {
      title,
      description,
      status: "ACTIVE",
      researchQuestions: [
        { question: "What approaches exist in this area?", order: 0 },
        { question: "How are they evaluated?", order: 1 },
      ],
    },
    // The first request of a test may meet a connection that the server is just closing
    maxRetries: 2,
  });

  if (!response.ok()) {
    throw new Error(`Failed to create study: ${response.status()} ${await response.text()}`);
  }

  const body = await response.json();
  return body.data;
}

/**
 * Create a study with inclusion/exclusion criteria.
 */
export async function createStudyWithCriteria(
  request: APIRequestContext,
  title: string = "Test Study with Criteria",
) {
  const study = await createStudyViaAPI(request, title);

  // Add criteria via the parameters endpoint (POST, not PATCH)
  const resp = await request.post(`/api/studies/${study.id}/parameters`, {
    data: {
      inclusionCriteria: [
        { criterion: "Must be a primary research study", order: 0 },
        { criterion: "Must be published in English", order: 1 },
      ],
      exclusionCriteria: [
        { criterion: "Short papers under 4 pages", order: 0 },
        { criterion: "Duplicate or extended version", order: 1 },
      ],
    },
  });

  if (!resp.ok()) {
    console.warn(`Warning: Failed to set criteria: ${resp.status()} ${await resp.text()}`);
  }

  return study;
}

/**
 * Create a study with criteria and classification facets.
 */
export async function createStudyWithFacets(
  request: APIRequestContext,
  title: string = "Test Study with Facets",
) {
  const study = await createStudyWithCriteria(request, title);

  // Get research question IDs to link facets
  const rqIds = (study.researchQuestions || []).map((rq: { id: string }) => rq.id);

  // One facet with categories, one that collects the papers' own concepts
  const facets = [
    {
      name: "Contribution",
      description: "What is the paper's main contribution?",
      kind: "one",
      categories: [
        { name: "Method", description: "A way to do something." },
        { name: "Tool", description: "Software to use." },
        { name: "Metric", description: "A way to measure." },
      ],
    },
    {
      name: "Topic",
      description: "Which concepts say what the paper is about?",
      kind: "concepts",
      categories: [],
    },
  ];
  for (const facet of facets) {
    const response = await request.post(`/api/studies/${study.id}/facets`, {
      data: { ...facet, researchQuestionIds: rqIds },
    });
    if (!response.ok()) {
      throw new Error(`Failed to create a facet: ${response.status()} ${await response.text()}`);
    }
  }

  return study;
}

/**
 * Add a source to a study via the API using multipart form data.
 */
export async function addSourceViaAPI(
  request: APIRequestContext,
  studyId: string,
  source: {
    title: string;
    authors?: string[];
    abstract?: string;
    venue?: string;
    publicationDate?: string;
  },
) {
  const metadata = {
    sourceType: "url" as const,
    title: source.title,
    authors: source.authors || ["Author A", "Author B"],
    abstract: source.abstract || "This is a test abstract.",
    venue: source.venue || "Test Conference",
    publicationDate: source.publicationDate || "2024-01-15",
    sourceCategory: "FORMAL" as const,
    url: "https://example.com/test-paper",
  };

  const response = await request.post(`/api/studies/${studyId}/sources/add`, {
    multipart: {
      metadata: JSON.stringify(metadata),
    },
  });

  if (!response.ok()) {
    throw new Error(`Failed to add source: ${response.status()} ${await response.text()}`);
  }

  const body = await response.json();
  return body.data;
}

/** The smallest PDF a reader opens, with these lines of text; further lists are further pages. */
export function tinyPdf(lines: string[], ...furtherPages: string[][]): Buffer {
  const pages = [lines, ...furtherPages];
  // After the catalog and the list of pages, each page takes two objects; the font is last
  const font = 3 + pages.length * 2;
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
  ];
  for (const [i, page] of pages.entries()) {
    const text = page
      .map((line, n) => `${n ? "0 -16 Td " : ""}(${line.replace(/[\\()]/g, "\\$&")}) Tj`)
      .join("\n");
    const stream = `BT /F1 11 Tf 60 760 Td\n${text}\nET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let file = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  file += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

/** A paper with its PDF, kept on title and abstract by a person. */
export async function addKeptPaperWithPdf(
  request: APIRequestContext,
  studyId: string,
  title: string,
) {
  const added = await request.post(`/api/studies/${studyId}/sources/add`, {
    multipart: {
      metadata: JSON.stringify({
        sourceType: "pdf",
        title,
        authors: ["Author A"],
        abstract: "It combines a symbolic planner with a language model.",
        venue: "Test Conference",
        publicationDate: "2024-01-15",
        sourceCategory: "FORMAL",
      }),
      file: {
        name: "paper.pdf",
        mimeType: "application/pdf",
        buffer: tinyPdf([
          title,
          "1 Introduction",
          "We combine a symbolic planner with a language model and evaluate it in simulation.",
          "2 Conclusion",
          "The agent reaches goals that take many steps.",
        ]),
      },
    },
  });
  if (!added.ok()) throw new Error(`Failed to add a paper: ${await added.text()}`);
  const paper = (await added.json()).data;
  const kept = await request.put(`/api/studies/${studyId}/sources/${paper.id}/decision`, {
    data: { status: "PENDING" },
  });
  if (!kept.ok()) throw new Error(`Failed to keep the paper: ${await kept.text()}`);
  return paper;
}

/** The papers of a plain CSV file, as an import takes it. */
export const csvOf = (papers: { title: string; doi?: string }[]) => ({
  name: "papers.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(
    ["Title,DOI,Year", ...papers.map((p) => `${p.title},${p.doi ?? ""},2025`)].join("\n"),
  ),
});

/** A study with papers that a person has kept on title and abstract, all without their PDF. */
export async function studyWithKeptPapers(
  request: APIRequestContext,
  title: string,
  papers: { title: string; doi?: string }[],
) {
  const study = await createStudyWithCriteria(request, title);
  const imported = await request.post(`/api/studies/${study.id}/import`, {
    multipart: { file: csvOf(papers), databaseSource: "CSV" },
  });
  expect(imported.ok()).toBeTruthy();
  const { data } = await (await request.get(`/api/studies/${study.id}`)).json();
  /** The id of each paper by its title */
  const ids: Record<string, string> = {};
  for (const source of data.sources) {
    const kept = await request.put(`/api/studies/${study.id}/sources/${source.id}/decision`, {
      data: { status: "PENDING" },
    });
    expect(kept.ok()).toBeTruthy();
    ids[source.title] = source.id;
  }
  return { id: study.id as string, ids };
}

/** A study with two facets and papers that a person has included. */
export async function studyWithIncludedPapers(
  request: APIRequestContext,
  title: string,
  papers = 3,
) {
  const study = await createStudyWithFacets(request, title);
  for (let i = 1; i <= papers; i++) {
    const source = await addSourceViaAPI(request, study.id, {
      title: `Planning Paper ${i}`,
      abstract: `Paper ${i} combines symbolic planning with a language model and evaluates it in simulation.`,
    });
    const included = await request.patch(`/api/studies/${study.id}/sources/${source.id}`, {
      data: { status: "INCLUDED" },
    });
    expect(included.ok()).toBeTruthy();
  }
  return study;
}

/** Classifies the papers with the made-up answers of the test mode, and waits for the end. */
export async function classify(page: Page, studyId: string, papers: number) {
  await page.goto(`/studies/${studyId}/classification`);
  await page.getByRole("button", { name: `Classify ${papers} papers` }).click();
  // The run goes on in the server; the counts of the scheme come with its end
  await expect(page.getByTestId("to-check")).toBeVisible({ timeout: 60_000 });
}
