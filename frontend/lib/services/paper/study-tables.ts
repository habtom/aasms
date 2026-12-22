/**
 * Every table a mapping study reports, filled from the study: how the papers were found
 * and selected, the classification scheme, the results, and the appendix with the included
 * and the excluded borderline papers (Petersen et al. 2015, Section 5.3).
 */
import { prisma } from "@/lib/db";
import { CONSENSUS, kappaFigure, kappaWord } from "@/lib/agreement";
import { latexText, type PaperTable, type TableCell } from "@/lib/latex";
import type { Rate, ScreeningEvaluation } from "@/lib/evaluation";
import { PHASES } from "@/lib/method-checklist";
import { criterionName } from "@/lib/plain-verdict";
import { EXCLUDED_WHERE, INCLUDED_WHERE } from "@/lib/source-groups";
import { studyCiteKeys } from "@/lib/services/export/bibtex-generator";
import { methodChecklist } from "@/lib/services/method/checklist";
import { reliability } from "@/lib/services/method/reliability";
import { judgedBy, screeningsOf } from "@/lib/run-parts";
import { loadEvaluation } from "@/lib/services/screening/evaluation-service";
import { searchCheck } from "@/lib/services/screening/search-check";
import { snowballingOverview } from "@/lib/services/snowballing/overview";
import { loadStudyMap, type StudyMap } from "@/lib/services/analysis/dimension-utils";
import { frequency } from "@/lib/services/analysis/frequency-service";
import { getStudyFlow } from "@/lib/services/analysis/flow-service";
import { placesOf, PLACES_SELECT } from "@/lib/services/analysis/mapping-table-service";
import { timeSeries } from "@/lib/services/analysis/timeseries-service";
import { flowTable, frequencyTable, reasonsTable, yearsTable } from "./analysis-tables";
import { citation, CITED } from "./cited";
import { examplesOf } from "./codebook";

export type TableGroup = "Method" | "Results" | "Appendix";

export interface StudyTableEntry {
  id: string;
  group: TableGroup;
  /** What it is for, in a line */
  about: string;
  table: PaperTable;
  /** Its cells name people, whom the replication package calls Reviewer 1, 2, ... */
  namesPeople?: boolean;
}

const day = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? "";
const pct = (part: number, whole: number) => (whole > 0 ? ((part / whole) * 100).toFixed(0) : "");

async function questionsTable(studyId: string): Promise<PaperTable> {
  const questions = await prisma.researchQuestion.findMany({
    where: { studyId },
    orderBy: { order: "asc" },
    select: { question: true, facets: { select: { facet: { select: { name: true } } } } },
  });
  return {
    caption: "Research questions",
    label: "research-questions",
    columns: [{ title: "ID" }, { title: "Question", wide: true }, { title: "Answered by" }],
    rows: questions.map((q, i) => [
      `RQ${i + 1}`,
      q.question,
      q.facets.map((f) => f.facet.name).join(", "),
    ]),
  };
}

async function searchTable(studyId: string): Promise<PaperTable> {
  const entries = await prisma.searchProtocolEntry.findMany({
    where: { studyId },
    orderBy: [{ dateSearched: "asc" }, { createdAt: "asc" }],
  });
  return {
    caption: "Database searches",
    label: "searches",
    columns: [
      { title: "Database" },
      { title: "Search string", wide: true },
      { title: "Searched on" },
      { title: "Publication dates" },
      { title: "Results", numeric: true },
    ],
    rows: entries.map((e) => [
      e.database,
      e.searchString,
      day(e.dateSearched),
      e.dateRangeFrom || e.dateRangeTo
        ? `${day(e.dateRangeFrom) || "start"} to ${day(e.dateRangeTo) || "end"}`
        : "all",
      e.totalResults,
    ]),
  };
}

async function criteriaTable(studyId: string): Promise<PaperTable> {
  const parameters = await prisma.studyParameters.findUnique({
    where: { studyId },
    select: {
      inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
      exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
    },
  });
  const rows = (kind: "I" | "E", list: { criterion: string }[] = []) =>
    list.map(({ criterion }, i) => {
      const { label, text } = criterionName(criterion, kind, i, Infinity);
      return [label, kind === "I" ? "Include if" : "Exclude if", text];
    });
  return {
    caption: "Inclusion and exclusion criteria",
    label: "criteria",
    columns: [{ title: "ID" }, { title: "Kind" }, { title: "Criterion", wide: true }],
    rows: [
      ...rows("I", parameters?.inclusionCriteria),
      ...rows("E", parameters?.exclusionCriteria),
    ],
  };
}

async function knownTable(studyId: string): Promise<PaperTable> {
  const { papers, summary } = await searchCheck(studyId);
  const words = { included: "included", excluded: "excluded", open: "not decided yet" };
  return {
    caption: "Known relevant papers and what became of them",
    label: "known-papers",
    columns: [
      { title: "Paper", wide: true },
      { title: "Year" },
      { title: "Found by the search" },
      { title: "In the study" },
    ],
    rows: papers.map((p) => [
      p.title,
      p.year,
      p.source ? "yes" : p.match === "ambiguous" ? "unclear" : "no",
      p.source ? words[p.source.standing] : "",
    ]),
    ...(summary && {
      note: `The search found ${summary.found} of ${summary.known} known papers (${pct(summary.found, summary.known)}%).`,
    }),
  };
}

async function snowballingTable(studyId: string): Promise<PaperTable> {
  const overview = await snowballingOverview(studyId);
  const rounds = overview?.rounds ?? [];
  const rate = (value: number | null) => (value === null ? "" : `${(value * 100).toFixed(1)}%`);
  return {
    caption: "Snowballing, round by round",
    label: "snowballing",
    columns: [
      { title: "Round" },
      { title: "Start papers", numeric: true },
      { title: "Papers examined", numeric: true },
      { title: "Left out on their record", numeric: true },
      { title: "Screened", numeric: true },
      { title: "Included", numeric: true },
      { title: "Efficiency", numeric: true },
    ],
    rows: rounds.map((r) => [
      String(r.number),
      r.seeds.total,
      r.examined,
      r.leftOut,
      r.taken,
      r.included,
      rate(r.efficiency),
    ]),
    note:
      "Papers examined: references and citations that were not in the study yet. Efficiency: " +
      "included papers of those examined (Wohlin 2014).",
  };
}

async function reliabilityTable(studyId: string): Promise<PaperTable> {
  const measured = await reliability(studyId);
  return {
    caption: "Agreement between people, and between people and the tool",
    label: "agreement",
    columns: [
      { title: "Decision" },
      { title: "Compared" },
      { title: "Papers", numeric: true },
      { title: "Same answer", numeric: true },
      { title: "Cohen's kappa", numeric: true },
      { title: "95% interval" },
      { title: "In words" },
    ],
    rows: measured.map((c) => [
      c.what,
      `${c.first}, ${c.second ?? "tool"}`,
      c.papers,
      `${pct(c.same, c.papers)}%`,
      kappaFigure(c.kappa.value),
      c.kappa.low === undefined
        ? ""
        : `${kappaFigure(c.kappa.low)} to ${kappaFigure(c.kappa.high!)}`,
      kappaWord(c.kappa.value),
    ]),
    note:
      "People on the screening: include, uncertain or exclude. A person and the tool: passed on " +
      "or excluded. Facets that take several categories: pooled kappa over the categories.",
  };
}

/** The tool's screening held against people: by the vote of its models, and by each alone. */
async function measuredTable(studyId: string): Promise<PaperTable> {
  const { raters } = await loadEvaluation(studyId);
  const measured = await Promise.all(
    raters
      .filter(({ rater }) => rater !== CONSENSUS)
      .map(({ rater }) => loadEvaluation(studyId, { rater })),
  );
  const figure = (value: number) => `${(value * 100).toFixed(1)}%`;
  const share = (r: Rate | null) => (r ? `${r.count} of ${r.total} (${figure(r.value)})` : "");
  const interval = (r: Rate | null) => (r ? `${figure(r.low)} to ${figure(r.high)}` : "");
  const row = (person: string | null, who: string, e: ScreeningEvaluation): TableCell[] => [
    person,
    who,
    e.compared,
    share(e.recall),
    interval(e.recall),
    share(e.passedOnOfExcluded),
    interval(e.passedOnOfExcluded),
    e.kappa ? kappaFigure(e.kappa.value) : "",
  ];
  const lost = measured[0]?.models.filter((m) => m.failed > 0) ?? [];
  return {
    caption: "The title and abstract screening of the tool against people's own decisions",
    label: "screening-measured",
    columns: [
      { title: "Person" },
      { title: "Decided by" },
      { title: "Papers", numeric: true },
      { title: "Recall" },
      { title: "95% interval" },
      { title: "Exclusions passed on" },
      { title: "95% interval" },
      { title: "Cohen's kappa", numeric: true },
    ],
    rows: measured.flatMap(({ rater, evaluation, models }) =>
      evaluation && evaluation.compared > 0
        ? [
            row(rater, models.length > 0 ? "vote of all models" : "the tool", evaluation),
            ...models.map((m) => row(null, `${m.model} alone`, m.evaluation)),
          ]
        : [],
    ),
    note:
      "Recall: of the papers the person passed on, those the tool passed on, that is kept or " +
      "left for a person. Exclusions passed on: of the papers the person excluded, those the " +
      "tool passed on all the same. One model alone: the same rule with its votes only. " +
      "Wilson intervals." +
      (lost.length > 0
        ? ` Votes that failed: ${lost.map((m) => `${m.model} ${m.failed} of ${m.votes}`).join(", ")}.`
        : ""),
  };
}

const RUN_WORDS: Record<string, string> = {
  import: "Title and abstract",
  resume: "Title and abstract",
  again: "Title and abstract, again",
  single: "One paper",
  full_text: "Full text",
  stability: "Stability check",
  classification: "Classification",
};

async function runsTable(studyId: string): Promise<PaperTable> {
  const runs = await prisma.screeningRun.findMany({
    where: { studyId, trigger: { not: "single" } },
    orderBy: { startedAt: "asc" },
    select: {
      stage: true,
      trigger: true,
      startedAt: true,
      paperCount: true,
      included: true,
      excluded: true,
      needsReview: true,
      config: true,
      criteria: true,
      serviceCommit: true,
    },
  });
  // A screening that stopped and was taken up again is one; a run that came to no result, none
  const [abstracts, others] = [
    runs.filter((run) => run.stage === "SCREENING"),
    runs.filter((run) => run.stage !== "SCREENING"),
  ];
  const whole = [...screeningsOf(abstracts), ...others.map((run) => [run])]
    .map((parts) => ({
      ...parts[0],
      papers: parts.reduce((total, part) => total + judgedBy(part), 0),
      commits: [...new Set(parts.flatMap((part) => part.serviceCommit?.slice(0, 7) ?? []))],
    }))
    .filter((run) => run.papers > 0)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  type Config = {
    mode?: string;
    promptFingerprint?: string;
    models?: { model: string; temperature?: number | null }[];
  } | null;
  return {
    caption: "Runs of the language models",
    label: "model-runs",
    columns: [
      { title: "Date" },
      { title: "Task" },
      { title: "Papers", numeric: true },
      { title: "Models", wide: true },
      { title: "Prompts" },
      { title: "Tool version" },
    ],
    rows: whole.map((run) => {
      const config = run.config as Config;
      return [
        day(run.startedAt),
        RUN_WORDS[run.trigger] ?? run.trigger,
        run.papers,
        (config?.models ?? [])
          .map((m) =>
            m.temperature == null ? m.model : `${m.model} (temperature ${m.temperature})`,
          )
          .join(", "),
        config?.promptFingerprint,
        run.commits.join(", "),
      ];
    }),
    note: "Prompts: the fingerprint of their wording; runs with the same one used the same prompts.",
  };
}

/** The codebook: every category with its definition and the words of a paper that is in it. */
async function schemeTable(studyId: string, keys: Map<string, string>): Promise<PaperTable> {
  const [facets, examples] = await Promise.all([
    prisma.facet.findMany({
      where: { studyId },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      include: { categories: { orderBy: { order: "asc" } } },
    }),
    examplesOf(studyId),
  ]);
  const example = (categoryId: string): TableCell => {
    const shown = examples.get(categoryId);
    if (!shown) return "";
    const by = citation(shown.paper, keys);
    const concept = shown.concept ? `${shown.concept}: ` : "";
    return {
      text: `${concept}"${shown.words}" (${by.text})`,
      tex: `${latexText(concept)}\`\`${latexText(shown.words)}'' (${by.tex})`,
    };
  };
  const row = (cells: TableCell[], shown: TableCell) =>
    examples.size > 0 ? [...cells, shown] : cells;
  return {
    caption: "Classification scheme",
    label: "scheme",
    long: true,
    columns: [
      { title: "Facet" },
      { title: "Category" },
      { title: "Definition", wide: true },
      ...(examples.size > 0 ? [{ title: "Example", wide: true }] : []),
    ],
    rows: facets.flatMap((f): TableCell[][] =>
      f.categories.length === 0
        ? [row([f.name, "in the papers' words", f.description], "")]
        : f.categories.map((c, i) =>
            row([i === 0 ? f.name : "", c.name, c.description], example(c.id)),
          ),
    ),
  };
}

async function checklistTable(studyId: string): Promise<PaperTable> {
  const checklist = await methodChecklist(studyId);
  return {
    caption: "Actions taken, after the checklist of Petersen et al. (2015)",
    label: "method-checklist",
    long: true,
    columns: [
      { title: "Phase" },
      { title: "Action", wide: true },
      { title: "Taken" },
      { title: "How", wide: true },
    ],
    rows: (checklist?.actions ?? []).map((a, i, all) => [
      i > 0 && PHASES[all[i - 1].phase].label === PHASES[a.phase].label
        ? ""
        : PHASES[a.phase].label,
      a.label,
      a.taken ? "yes" : "no",
      a.taken ? [a.note, a.evidence].filter(Boolean).join(". ") : (a.note ?? ""),
    ]),
    ...(checklist && {
      note:
        `${checklist.taken} of ${checklist.actions.length} actions (${Math.round(checklist.ratio * 100)}%). ` +
        `Scores: ${checklist.scores.map((s) => `${s.label.toLowerCase()} ${s.score} of ${s.max}`).join(", ")}.`,
    }),
  };
}

async function venuesTable(studyId: string, included: number): Promise<PaperTable> {
  const venues = await prisma.source.groupBy({
    by: ["venue"],
    where: { studyId, ...INCLUDED_WHERE, venue: { not: null } },
    _count: { venue: true },
    orderBy: [{ _count: { venue: "desc" } }, { venue: "asc" }],
  });
  const known = venues.reduce((sum, v) => sum + v._count.venue, 0);
  const several = venues.filter((v) => v._count.venue > 1);
  const rest = venues.length - several.length;
  return {
    caption: "Venues with more than one included paper",
    label: "venues",
    columns: [
      { title: "Venue", wide: true },
      { title: "Papers", numeric: true },
    ],
    rows: several.map((v) => [v.venue, v._count.venue]),
    note:
      `${known} papers in ${venues.length} venues; ${rest} of them have one paper each.` +
      (included > known ? ` ${included - known} papers have no venue on record.` : ""),
  };
}

/** The included papers with their numbers, which the other appendix tables use as well. */
async function appendix(studyId: string, keys: Map<string, string>): Promise<StudyTableEntry[]> {
  const [papers, facets, out] = await Promise.all([
    prisma.source.findMany({
      where: { studyId, ...INCLUDED_WHERE },
      orderBy: [{ title: "asc" }, { id: "asc" }],
      select: { ...CITED, analysis: PLACES_SELECT },
    }),
    prisma.facet.findMany({
      where: { studyId },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true },
    }),
    // Out in the end, but not clearly: a person or the tool had let the paper pass before
    prisma.source.findMany({
      where: {
        studyId,
        AND: [
          EXCLUDED_WHERE,
          {
            OR: [
              { screeningVerdict: { in: ["INCLUDE", "REVIEW"] } },
              { fullTextVerdict: { not: null } },
              { referenceDecisions: { some: { decision: { in: ["INCLUDE", "UNCERTAIN"] } } } },
            ],
          },
        ],
      },
      orderBy: [{ title: "asc" }, { id: "asc" }],
      select: {
        ...CITED,
        personDecisions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { reason: true, note: true, toStatus: true },
        },
        fullTextVerdict: true,
        analysis: { select: { inclusionCriteria: true, exclusionCriteria: true } },
      },
    }),
  ]);
  const ruledOut = (paper: (typeof out)[number]): string => {
    const said = paper.personDecisions[0];
    if (said?.toStatus === "EXCLUDED" && (said.reason || said.note)) {
      return [said.reason, said.note].filter(Boolean).join(": ");
    }
    // Inclusion criteria found not met, and exclusion criteria found met, by their label
    type Stored = {
      criterion?: string;
      decision?: boolean;
      fulfilled?: boolean;
      undecided?: boolean;
    };
    const against = (value: unknown, kind: "I" | "E") =>
      (Array.isArray(value) ? (value as Stored[]) : []).flatMap((c, i) =>
        !c.undecided && (c.decision ?? c.fulfilled) === (kind === "E")
          ? [criterionName(c.criterion, kind, i).label]
          : [],
      );
    return [
      ...against(paper.analysis?.inclusionCriteria, "I"),
      ...against(paper.analysis?.exclusionCriteria, "E"),
    ].join(", ");
  };
  const id = (i: number) => `P${i + 1}`;
  return [
    {
      id: "papers",
      group: "Appendix",
      about: "Every included paper with its number, to cite in the text and the other tables",
      table: {
        caption: "Included papers",
        label: "included-papers",
        long: true,
        columns: [
          { title: "ID" },
          { title: "Reference" },
          { title: "Title", wide: true },
          { title: "Venue", wide: true },
        ],
        rows: papers.map((p, i) => [id(i), citation(p, keys), p.title, p.venue]),
      },
    },
    {
      id: "map",
      group: "Appendix",
      about: "Where each included paper stands on every facet",
      table: {
        caption: "Classification of the included papers",
        label: "classified-papers",
        long: true,
        columns: [
          { title: "ID" },
          { title: "Reference" },
          ...facets.map((f) => ({ title: f.name, wide: true })),
        ],
        rows: papers.map((p, i) => {
          const places = placesOf(p.analysis);
          return [id(i), citation(p, keys), ...facets.map((f) => (places[f.id] ?? []).join("; "))];
        }),
      },
    },
    {
      id: "borderline",
      group: "Appendix",
      about: "Excluded papers that a person or the tool had let pass at first, with the reason",
      table: {
        caption: "Excluded borderline papers",
        label: "borderline-papers",
        long: true,
        columns: [
          { title: "Reference" },
          { title: "Title", wide: true },
          { title: "Reason", wide: true },
        ],
        rows: out.map((p) => [citation(p, keys), p.title, ruledOut(p)]),
        note:
          "Papers that passed the screening of title and abstract, or that a reviewer would " +
          "have included or was uncertain about, and that were excluded in the end.",
      },
    },
  ];
}

function resultTables(map: StudyMap): StudyTableEntry[] {
  const by = (
    id: string,
    name: string,
    about: string,
    dimension: Parameters<typeof frequency>[1],
  ): StudyTableEntry => ({
    id,
    group: "Results",
    about,
    table: frequencyTable(frequency(map, dimension), name),
  });
  return [
    {
      id: "years",
      group: "Results",
      about: "When the papers appeared",
      table: yearsTable(timeSeries(map), null),
    },
    by("venue-types", "Venue type", "Where the papers appeared", { type: "venue-type" }),
    ...map.facets.map((f) =>
      by(`facet-${f.id}`, f.name, `How the papers spread over ${f.name.toLowerCase()}`, {
        type: "facet",
        facetId: f.id,
      }),
    ),
  ];
}

/** All tables that have something to show, in the order a paper would report them. */
export async function studyTables(studyId: string): Promise<StudyTableEntry[]> {
  const [map, flow, keys] = await Promise.all([
    loadStudyMap(studyId),
    getStudyFlow(studyId),
    studyCiteKeys(studyId),
  ]);
  const method = (
    id: string,
    about: string,
    table: PaperTable,
    namesPeople = false,
  ): StudyTableEntry => ({ id, group: "Method", about, table, namesPeople });
  const [
    questions,
    search,
    criteria,
    known,
    snowballing,
    agreement,
    measured,
    scheme,
    runs,
    checklist,
    venues,
    end,
  ] = await Promise.all([
    questionsTable(studyId),
    searchTable(studyId),
    criteriaTable(studyId),
    knownTable(studyId),
    snowballingTable(studyId),
    reliabilityTable(studyId),
    measuredTable(studyId),
    schemeTable(studyId, keys),
    runsTable(studyId),
    checklistTable(studyId),
    venuesTable(studyId, map.papers.length),
    appendix(studyId, keys),
  ]);
  const all: StudyTableEntry[] = [
    method("questions", "The questions, and the facets that answer them", questions),
    method("searches", "Every search of the search protocol", search),
    method("criteria", "What a paper had to meet", criteria),
    method("known-papers", "Whether the search found papers known before", known),
    method("snowballing", "What following references and citations brought", snowballing),
    method("flow", "The numbers of the flow diagram", flowTable(flow)),
    method("reasons", "Why papers were excluded, at each step", reasonsTable(flow)),
    method("agreement", "How reliable the decisions are, as far as measured", agreement, true),
    method("measured", "The calibration: what the tool keeps of what people keep", measured, true),
    method("scheme", "The codebook: every category with its definition and an example", scheme),
    method("runs", "Which models did what, when, and with which prompts", runs),
    method("checklist", "The method checklist with how each action was done", checklist, true),
    ...resultTables(map),
    {
      id: "venues",
      group: "Results",
      about: "The venues that come up more than once",
      table: venues,
    },
    ...end,
  ];
  // A facet may be called like another table, and LaTeX wants every label once
  const taken = new Set<string>();
  return all
    .filter((entry) => entry.table.rows.length > 0)
    .map((entry) => {
      let label = entry.table.label;
      for (let n = 2; taken.has(label); n++) label = `${entry.table.label}-${n}`;
      taken.add(label);
      return { ...entry, table: { ...entry.table, label } };
    });
}
