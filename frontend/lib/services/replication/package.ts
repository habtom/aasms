/**
 * The replication package of a study: what others need to check it and to do it again, as
 * one ZIP file to publish beside the paper. The papers' texts and abstracts belong to
 * their publishers and stay out, and so do the names of people unless they are wanted.
 */
import JSZip from "jszip";
import { PythonServiceError } from "@/lib/api-utils/source-preparation";
import { frontendVersion } from "@/lib/app-version";
import { prisma } from "@/lib/db";
import { csvTable, latexTable, markdownTable, type PaperTable, type TableCell } from "@/lib/latex";
import { PYTHON_SERVICE_URL } from "@/lib/python-service";
import {
  generateBibTeXFile,
  studyCiteKeys,
  withoutFields,
} from "@/lib/services/export/bibtex-generator";
import { studyTables } from "@/lib/services/paper/study-tables";
import { fileSlug } from "@/lib/services/study-transfer/transfer";
import { peopleOf, type People } from "./people";
import { fixesOf } from "@/lib/services/screening/fixed-setup";
import { runSetup } from "@/lib/fixed-setup";
import { readmeText, type PromptStep } from "./readme";
import { papersFile, recordFiles, type PackageFile } from "./records";

/** Everybody who decided or changed something in the study, in the order they first did. */
async function everybody(studyId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ who: string }[]>`
    SELECT who FROM (
      SELECT rater AS who, "createdAt" AS at FROM "ReferenceDecision" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT "decidedBy", "createdAt" FROM "ReferenceDecision" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT rater, "createdAt" FROM "ReferenceClassification" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT "decidedBy", "createdAt" FROM "ReferenceClassification" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT p."decidedBy", p."createdAt" FROM "PersonDecision" p
        JOIN "Source" s ON s.id = p."sourceId" WHERE s."studyId" = ${studyId}
      UNION ALL
      SELECT "auditDecidedBy", "auditDecidedAt" FROM "Source" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT r."checkedBy", r."checkedAt" FROM "FacetResult" r
        JOIN "Facet" f ON f.id = r."facetId" WHERE f."studyId" = ${studyId}
      UNION ALL
      SELECT "createdBy", "createdAt" FROM "SchemeChange" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT "startedBy", "startedAt" FROM "ScreeningRun" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT "fixedBy", "createdAt" FROM "FixedSetup" WHERE "studyId" = ${studyId}
      UNION ALL
      SELECT c."decidedBy", r."startedAt" FROM "SnowballCandidate" c
        JOIN "SnowballRound" r ON r.id = c."roundId" WHERE r."studyId" = ${studyId}
    ) people
    WHERE who IS NOT NULL
    GROUP BY who
    ORDER BY min(at), who
  `;
  return rows.map((row) => row.who);
}

const STEP_OF_STAGE = {
  SCREENING: "screening",
  FULL_TEXT: "screening",
  CLASSIFICATION: "classification",
};

async function runsFile(studyId: string, people: People) {
  const [runs, fixes] = await Promise.all([
    prisma.screeningRun.findMany({
      where: { studyId },
      orderBy: { startedAt: "asc" },
      omit: { studyId: true, importBatchId: true },
    }),
    fixesOf(studyId),
  ]);
  /** How a screening of titles and abstracts stands to the set-up the study fixed */
  const standing = (run: (typeof runs)[number]) => {
    const setup = run.stage === "SCREENING" ? runSetup(fixes, run) : null;
    return (
      setup && {
        fixedAt: setup.fixedAt,
        state: setup.state,
        differences: setup.differences,
        versions: setup.versions,
      }
    );
  };
  const used = runs.map((run) => ({
    step: STEP_OF_STAGE[run.stage],
    fingerprint: (run.config as { promptFingerprint?: string } | null)?.promptFingerprint ?? null,
  }));
  const file: PackageFile = {
    path: "runs.json",
    about: "Every run of the models: models, settings, criteria or facets as sent, use and cost",
    content: JSON.stringify(
      runs.map((run) => ({
        ...run,
        startedBy: people.who(run.startedBy),
        ...(fixes.length > 0 ? { fixedSetup: standing(run) } : {}),
      })),
      null,
      2,
    ),
  };
  const screenings = runs.filter((run) => run.stage === "SCREENING").map(standing);
  return {
    files: runs.length > 0 ? [file] : [],
    used,
    fixed:
      fixes.length > 0
        ? {
            same: screenings.filter((s) => s && s.state !== "differs").length,
            differing: screenings.filter((s) => s?.state === "differs").length,
            versions: screenings.filter((s) => s && s.versions.length > 0).length,
          }
        : null,
  };
}

/** The wording of the prompts, which only the python service knows. */
async function promptFiles(): Promise<{ files: PackageFile[]; steps: PromptStep[] }> {
  let steps: (PromptStep & { prompts: { name: string; text: string }[] })[];
  try {
    const response = await fetch(`${PYTHON_SERVICE_URL}/api/prompts`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    ({ steps } = await response.json());
  } catch (error) {
    console.error("The prompts could not be read:", error);
    throw new PythonServiceError(
      "The python service does not answer, so the package would lack the prompts. " +
        "Check that it is running, then try again.",
    );
  }
  const about: Record<string, string> = {
    screening: "What the models are asked in the screening",
    classification: "What the models are asked in the classification",
    coding: "What the models are asked in the open coding and for drafts of answers",
  };
  return {
    steps,
    files: steps.map(({ step, fingerprint, prompts }) => ({
      path: `prompts/${step}.md`,
      about: about[step] ?? step,
      content:
        `# ${about[step] ?? step}\n\nFingerprint of this wording: ${fingerprint}\n\n` +
        prompts.map((p) => `## ${p.name}\n\n~~~text\n${p.text}\n~~~\n`).join("\n"),
    })),
  };
}

/** The tables for the paper, with people's names as the package has them. */
async function tableFiles(studyId: string, people: People): Promise<PackageFile[]> {
  const said = (cell: TableCell) => (typeof cell === "string" ? people.inWords(cell) : cell);
  const tables = (await studyTables(studyId)).map(({ about, table, namesPeople }) => ({
    about,
    table: namesPeople ? { ...table, rows: table.rows.map((row) => row.map(said)) } : table,
  }));
  const all = (write: (table: PaperTable) => string) =>
    tables.map((t) => write(t.table)).join("\n");
  return [
    ...tables.map(({ about, table }) => ({
      path: `tables/${table.label}.csv`,
      about,
      content: csvTable(table),
      rows: table.rows.length,
    })),
    { path: "tables/tables.tex", about: "All tables as LaTeX", content: all(latexTable) },
    { path: "tables/tables.md", about: "All tables as Markdown", content: all(markdownTable) },
  ];
}

async function referencesFile(studyId: string, keys: Map<string, string>): Promise<PackageFile> {
  const sources = await prisma.source.findMany({
    where: { studyId },
    orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
  });
  const published = sources.map((source) => ({
    ...source,
    abstract: null,
    // Reference managers also store where a file lies on somebody's computer
    bibtex: source.bibtex && withoutFields(source.bibtex, ["abstract", "file", "annote"]),
  }));
  return {
    path: "references.bib",
    about: "The reference of every paper, without its abstract",
    content: generateBibTeXFile(published, keys),
  };
}

export async function replicationPackage(studyId: string, { named }: { named: boolean }) {
  const study = await prisma.study.findUnique({ where: { id: studyId }, select: { title: true } });
  if (!study) return null;
  const [names, keys] = await Promise.all([everybody(studyId), studyCiteKeys(studyId)]);
  const people = peopleOf(names, named);
  const runs = await runsFile(studyId, people);
  // A study without models asked nothing
  const prompts = runs.used.length > 0 ? await promptFiles() : { files: [], steps: [] };
  const published = { id: studyId, keys, people };
  const [papers, records, references, tables] = await Promise.all([
    papersFile(published),
    recordFiles(published),
    referencesFile(studyId, keys),
    tableFiles(studyId, people),
  ]);
  const files = [papers.file, ...records, references, ...runs.files, ...prompts.files, ...tables];
  const savedAt = new Date();
  const readme = readmeText({
    title: study.title,
    savedAt,
    commit: frontendVersion().commit,
    steps: papers.steps,
    files,
    named,
    prompts: prompts.steps,
    runs: runs.used,
    fixed: runs.fixed,
  });

  const zip = new JSZip();
  zip.file("README.md", readme);
  for (const file of files) zip.file(file.path, file.content);
  return {
    filename: `replication-package-${fileSlug(study.title)}-${savedAt.toISOString().slice(0, 10)}.zip`,
    content: await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" }),
  };
}
