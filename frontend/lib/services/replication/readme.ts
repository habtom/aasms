import type { FlowStep } from "@/lib/study-flow";
import { STEP_WORDS, type PackageFile } from "./records";

export interface PromptStep {
  step: string;
  fingerprint: string;
}

interface About {
  title: string;
  savedAt: Date;
  commit: string | null;
  steps: Map<FlowStep, number>;
  files: PackageFile[];
  /** Whether people appear by their names */
  named: boolean;
  /** The fingerprints of the prompts of now, by the step they belong to */
  prompts: PromptStep[];
  /** Of every run: its step and the fingerprint of the prompts it used */
  runs: { step: string; fingerprint: string | null }[];
  /**
   * Where the study fixed a set-up: how many screenings of titles and abstracts ran with
   * it, how many otherwise, and in how many a model answered with a version the fixed
   * run never had
   */
  fixed?: { same: number; differing: number; versions: number } | null;
}

const cell = (text: string | number) => String(text).replace(/\|/g, "\\|").replace(/\s+/g, " ");
const table = (heads: string[], rows: (string | number)[][]) =>
  [heads, heads.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n");

/** Whether the screenings ran with the set-up the study fixed. */
function fixedText(fixed: About["fixed"]): string {
  if (!fixed) return "";
  const runs = (n: number) => `${n} ${n === 1 ? "screening" : "screenings"}`;
  return `

The study fixed the set-up of its screening of titles and abstracts: the models with their
settings, the prompts and the criteria of the run that was measured against people
(fixed-setups.csv). ${runs(fixed.same)} of titles and abstracts ran with that set-up${
    fixed.differing > 0 ? `, ${fixed.differing} with another one` : ""
  }; runs.json says for each of them under \`fixedSetup\` whether it did, and what differed.${
    fixed.versions > 0
      ? ` In ${runs(fixed.versions)} a provider answered with a version of a model that the fixed run
never had (\`versions\` there).`
      : ""
  }`;
}

/** What the models were asked, and whether the prompts in the package are those they got. */
function modelsText({ prompts, runs, fixed }: About): string {
  if (runs.length === 0) return "No run of a model is on record for this study.";
  const now = new Map(prompts.map((p) => [p.step, p.fingerprint]));
  const other = [
    ...new Set(
      runs.filter((r) => r.fingerprint !== now.get(r.step)).map((r) => r.fingerprint ?? "none"),
    ),
  ];
  return `runs.json says for every run which models worked, with which settings, criteria and questions,
what they used and when. The folder prompts holds the wording of the prompts, with a made-up
paper in place of a real one. ${
    other.length === 0
      ? "Every run of the study used this wording."
      : `Runs with another
fingerprint (${other.join(", ")}) used an earlier wording. It is in the code at the commit that runs.json
gives for them, in python-service/src/core/prompts.py.`
  }${fixedText(fixed)}`;
}

/** What the package holds and how to read it, for somebody who has only the package. */
export function readmeText(about: About): string {
  const { title, savedAt, commit, steps, files, named } = about;
  const tables = files.filter((f) => f.columns);
  const has = (path: string) => files.some((f) => f.path === path);
  const origins = [
    `- The flow diagram: papers.csv, counted by \`step\` and by the first of the \`reasons\`. Duplicates
  were taken out before; tables/flow.csv has their number.`,
    has("decisions.csv") &&
      `- The agreement between people: the rows of kind "reading" in decisions.csv${
        has("classification-readings.csv")
          ? ", and\n  classification-readings.csv for the facets"
          : ""
      }.`,
    has("classification.csv") &&
      "- The map: classification.csv, for the papers that papers.csv calls included.",
  ].filter(Boolean);
  return `# Replication package: ${title.replace(/\s+/g, " ").trim()}

The records, decisions and counts behind a systematic mapping study. It was made with AASMS,
an assistant for such studies (https://github.com/habtom/aasms${commit ? `, commit ${commit}` : ""}), which
saved this package on ${savedAt.toISOString().slice(0, 10)}.

${table(
  ["To fill in before publishing", ""],
  [
    ["Authors", ""],
    ["Paper", ""],
    ["License", ""],
  ],
)}

## What became of the papers

${table(
  ["Step", "Papers"],
  [
    ...(Object.keys(STEP_WORDS) as FlowStep[])
      .filter((step) => steps.get(step))
      .map((step) => [STEP_WORDS[step], steps.get(step)!]),
    ["all, without duplicates", [...steps.values()].reduce((sum, n) => sum + n, 0)],
  ],
)}

## Files

${table(
  ["File", "What it holds", "Rows"],
  files.map((f) => [f.path, f.about, f.rows ?? ""]),
)}

A paper has the same key in every file: the column \`paper\`, and its entry in references.bib.
The CSV files are in UTF-8. A cell that begins with =, +, - or @ has an apostrophe before it,
so that a spreadsheet does not take it for a formula.

## Where the numbers of the paper come from

${origins.join("\n")}

## The models

${modelsText(about)}

## What is not here

- The PDFs, their texts and the abstracts belong to the publishers. The DOIs lead to them.
- ${
    named
      ? "Nothing about the people but their names, decisions and notes."
      : "The names of the people who decided. They are called Reviewer 1, Reviewer 2 and so on."
  }

## Columns

${tables
  .map(
    (f) =>
      `### ${f.path}\n\n${table(
        ["Column", "What it holds"],
        f.columns!.map((c) => [c.name, c.about]),
      )}`,
  )
  .join("\n\n")}
`;
}
