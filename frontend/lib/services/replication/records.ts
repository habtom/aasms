/**
 * The records of a study as CSV files that others can read without the tool. Every file
 * names a paper by its key in the file of references, and says itself what its columns
 * hold: the README of the package is written from that.
 */
import { BASIS_WORDS, OUTCOME_WORDS } from "@/lib/classification";
import { codeKey } from "@/lib/codes";
import { prisma } from "@/lib/db";
import { DIFFERENCE_CAUSES, isDifferenceCause } from "@/lib/differences";
import { criterionName } from "@/lib/plain-verdict";
import { publicationYear } from "@/lib/publication-year";
import { statusLabel } from "@/lib/screening-provenance";
import { loadStudyMap } from "@/lib/services/analysis/dimension-utils";
import { loadExclusionReasons } from "@/lib/services/analysis/exclusion-reasons";
import { toCsv, type CsvCell } from "@/lib/services/export/csv";
import { cameFrom } from "@/lib/services/pdfs/find";
import { DATABASE_NAMES, stepOf, type FlowStep } from "@/lib/study-flow";
import { VENUE_TYPE_WORDS } from "@/lib/venue-type";
import { voteAnswer } from "@/lib/votes";
import type { People } from "./people";

export interface PackageFile {
  path: string;
  about: string;
  content: string;
  /** Of a table: its rows, and what each column holds */
  rows?: number;
  columns?: { name: string; about: string }[];
}

export interface PublishedStudy {
  id: string;
  /** Each paper's key in the file of references */
  keys: Map<string, string>;
  people: People;
}

interface Column<T> {
  name: string;
  about: string;
  value: (row: T) => CsvCell;
}

function csvFile<T>(path: string, about: string, rows: T[], columns: Column<T>[]): PackageFile {
  return {
    path,
    about,
    rows: rows.length,
    columns: columns.map((c) => ({ name: c.name, about: c.about })),
    content: toCsv(
      columns.map((c) => c.name),
      rows.map((row) => columns.map((c) => c.value(row))),
    ),
  };
}

const PAPER = "The paper, by its key in references.bib";
const FOUND = "yes: these words are in the text the model was given; no: they are not";
const time = (date: Date | null | undefined) => date?.toISOString() ?? null;
const yesNo = (value: boolean | null | undefined) =>
  value === null || value === undefined ? null : value ? "yes" : "no";

export const STEP_WORDS: Record<FlowStep, string> = {
  included: "included",
  outOnAbstract: "excluded on title and abstract",
  outOnText: "excluded on the full text",
  waiting: "title and abstract not decided",
  textMissing: "full text not at hand",
  textOpen: "full text not decided",
};

/** Every paper with the step it came to; also counts how many came to each. */
export async function papersFile({ id: studyId, keys }: PublishedStudy) {
  const [sources, reasonsOf, map] = await Promise.all([
    prisma.source.findMany({
      where: { studyId },
      orderBy: [{ uploadedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        title: true,
        authors: true,
        publicationDate: true,
        venue: true,
        venueType: true,
        doi: true,
        originalUrl: true,
        status: true,
        finalDecision: true,
        needsPdf: true,
        hasPdf: true,
        storagePath: true,
        metadataExtension: true,
        screeningVerdict: true,
        fullTextVerdict: true,
        importBatch: {
          select: {
            databaseSource: true,
            searchProtocolEntry: { select: { database: true } },
            snowballRound: { select: { number: true } },
          },
        },
        personDecisions: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { fromStatus: true, toStatus: true, stage: true },
        },
      },
    }),
    loadExclusionReasons(studyId),
    loadStudyMap(studyId),
  ]);
  const number = new Map(map.papers.map((p, i) => [p.id, `P${i + 1}`]));
  const papers = sources.map(({ personDecisions, ...source }) => {
    const person = personDecisions[0] ?? null;
    return { ...source, person, step: stepOf({ ...source, person }) };
  });
  const steps = new Map<FlowStep, number>();
  for (const { step } of papers) steps.set(step, (steps.get(step) ?? 0) + 1);

  const file = csvFile(
    "papers.csv",
    "Every record of the study without duplicates: where it was found, the step it came to and " +
      "why it was excluded",
    papers,
    [
      { name: "paper", about: PAPER, value: (p) => keys.get(p.id) },
      {
        name: "number",
        about: "Of an included paper: its number in the tables",
        value: (p) => number.get(p.id),
      },
      { name: "title", about: "Its title", value: (p) => p.title },
      { name: "authors", about: "Its authors", value: (p) => p.authors.join("; ") },
      {
        name: "year",
        about: "Year of publication",
        value: (p) => publicationYear(p.publicationDate),
      },
      { name: "venue", about: "Journal, conference or publisher", value: (p) => p.venue },
      {
        name: "venue_type",
        about: "The kind of venue",
        value: (p) => p.venueType && VENUE_TYPE_WORDS[p.venueType],
      },
      { name: "doi", about: "Its DOI, which leads to the text", value: (p) => p.doi },
      {
        name: "url",
        about: "Its address where it has no DOI",
        value: (p) => (p.doi ? null : p.originalUrl),
      },
      {
        name: "found_by",
        about: "The database, the round of snowballing, or by hand",
        value: ({ importBatch: batch }) =>
          !batch
            ? "added by hand"
            : batch.databaseSource === "SNOWBALLING"
              ? ["snowballing", batch.snowballRound && `round ${batch.snowballRound.number}`]
                  .filter(Boolean)
                  .join(", ")
              : (batch.searchProtocolEntry?.database ??
                DATABASE_NAMES[batch.databaseSource] ??
                batch.databaseSource),
      },
      { name: "step", about: "The step it came to", value: (p) => STEP_WORDS[p.step] },
      {
        name: "text_from",
        about:
          "Where its full text came from: the service that had a free copy, uploaded, or its " +
          "web page (read by the tool, or in a browser with the extension)",
        value: (p) => cameFrom(p)?.toLowerCase(),
      },
      {
        name: "reasons",
        about: "The criteria that excluded it. The flow diagram counts it under the first",
        value: (p) =>
          p.step.startsWith("out")
            ? reasonsOf([p.id])
                .reasons.map((r) => r.label || r.text)
                .join("; ")
            : null,
      },
      {
        name: "tool_on_abstract",
        about:
          "The tool's verdict on title and abstract: include, exclude, or review if a criterion stayed open",
        value: (p) => p.screeningVerdict?.toLowerCase(),
      },
      {
        name: "tool_on_text",
        about: "The tool's verdict on the full text",
        value: (p) => p.fullTextVerdict?.toLowerCase(),
      },
      {
        name: "last_word",
        about: "Whether a person or the tool decided last",
        value: (p) => (p.person ? "person" : p.screeningVerdict ? "tool" : null),
      },
    ],
  );
  return { file, steps };
}

/** What people decided on papers, for the study and apart from it. */
async function decisionsFile({ id: studyId, keys, people }: PublishedStudy) {
  const [readings, moves, checks] = await Promise.all([
    prisma.referenceDecision.findMany({ where: { studyId }, orderBy: { createdAt: "asc" } }),
    prisma.personDecision.findMany({
      where: { source: { studyId } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.source.findMany({
      where: { studyId, auditDecision: { not: null } },
      orderBy: { auditDecidedAt: "asc" },
      select: {
        id: true,
        auditDecision: true,
        auditDecidedAt: true,
        auditDecidedBy: true,
        auditNote: true,
      },
    }),
  ]);
  const MOVED: Record<string, string> = {
    EXCLUDED: "exclude",
    INCLUDED: "include",
    PENDING: "on to the full text",
    NEEDS_REVIEW: "left open",
  };
  return csvFile(
    "decisions.csv",
    "Every decision of a person on a paper",
    [
      ...readings.map((r) => ({
        paper: r.sourceId,
        kind: "reading",
        person: people.who(r.rater),
        stage: "ABSTRACT" as string | null,
        decision: r.decision.toLowerCase(),
        reason: r.reason,
        note: r.note,
        seconds: r.seconds,
        cause: isDifferenceCause(r.differenceCause)
          ? DIFFERENCE_CAUSES[r.differenceCause].label
          : null,
        causeNote: r.differenceNote,
        at: r.createdAt as Date | null,
      })),
      ...moves.map((m) => ({
        paper: m.sourceId,
        kind: "study",
        person: people.who(m.decidedBy),
        stage: m.stage,
        decision: MOVED[m.toStatus] ?? statusLabel(m.toStatus).toLowerCase(),
        reason: m.reason,
        note: m.note,
        seconds: null,
        cause: null,
        causeNote: null,
        at: m.createdAt,
      })),
      ...checks.map((c) => ({
        paper: c.id,
        kind: "check",
        person: people.who(c.auditDecidedBy),
        stage: "ABSTRACT",
        decision: c.auditDecision!.toLowerCase(),
        reason: null,
        note: c.auditNote,
        seconds: null,
        cause: null,
        causeNote: null,
        at: c.auditDecidedAt,
      })),
    ],
    [
      { name: "paper", about: PAPER, value: (d) => keys.get(d.paper) },
      {
        name: "kind",
        about:
          "reading: made alone, to measure agreement, or by two reviewers together (Consensus); " +
          "study: decided the paper's place in the study; check: whether an exclusion by the tool was right",
        value: (d) => d.kind,
      },
      { name: "person", about: "Who decided, where that was recorded", value: (d) => d.person },
      {
        name: "read",
        about: "What the person had read: the abstract or the full text",
        value: (d) => d.stage && (d.stage === "ABSTRACT" ? "abstract" : "full text"),
      },
      { name: "decision", about: "The decision", value: (d) => d.decision },
      { name: "criterion", about: "The criterion named for it", value: (d) => d.reason },
      { name: "note", about: "What the person noted", value: (d) => people.inWords(d.note) },
      { name: "seconds", about: "Time spent on the paper", value: (d) => d.seconds },
      {
        name: "why_tool_differs",
        about: "Where the tool decided otherwise: the cause found on reading the paper again",
        value: (d) => [d.cause, people.inWords(d.causeNote)].filter(Boolean).join(": "),
      },
      { name: "at", about: "When (UTC)", value: (d) => time(d.at) },
    ],
  );
}

async function votesFile({ id: studyId, keys }: PublishedStudy) {
  const votes = await prisma.analysisVote.findMany({
    where: { analysis: { source: { studyId } } },
    orderBy: [
      { createdAt: "asc" },
      { criterionType: "asc" },
      { criterionIndex: "asc" },
      { id: "asc" },
    ],
    include: { analysis: { select: { sourceId: true } } },
  });
  return csvFile("votes.csv", "Every vote of a model on a criterion, of every run", votes, [
    { name: "paper", about: PAPER, value: (v) => keys.get(v.analysis.sourceId) },
    {
      name: "read",
      about: "What the model was given: the abstract or the full text",
      value: (v) => (v.stage === "SCREENING" ? "abstract" : "full text"),
    },
    {
      name: "criterion",
      about: "The criterion, as the study names it",
      value: (v) =>
        criterionName(
          v.criterionText,
          v.criterionType === "INCLUSION" ? "I" : "E",
          v.criterionIndex,
        ).label,
    },
    { name: "wording", about: "Its wording in this run", value: (v) => v.criterionText },
    { name: "model", about: "The model", value: (v) => v.model ?? v.provider },
    {
      name: "answered_by",
      about: "The version of it that the provider named in its answer, where it named one",
      value: (v) => v.served,
    },
    {
      name: "vote",
      about: "yes: the paper meets the criterion; no; unclear: the text leaves it open; failed",
      value: voteAnswer,
    },
    {
      name: "confidence",
      about: "How sure the model said it was, from 0 to 1",
      value: (v) => (v.error ? null : v.confidence),
    },
    { name: "quote", about: "The words of the paper it rests on", value: (v) => v.quote },
    { name: "quote_found", about: FOUND, value: (v) => yesNo(v.quoteFound) },
    { name: "reasoning", about: "The model's reason", value: (v) => v.reasoning },
    { name: "error", about: "Why a vote failed", value: (v) => v.error },
    {
      name: "reply",
      about:
        "The reply as the model wrote it, which vote, quote and reason were read from; " +
        "with all criteria in one call, its one reply to all of them. Empty for a model " +
        "that sent nothing, and for votes from before replies were kept",
      value: (v) => v.reply,
    },
    { name: "run", about: "The run, as in runs.json", value: (v) => v.runId },
    {
      name: "superseded",
      about: "yes: a later run voted on the paper again, and its votes count",
      value: (v) => yesNo(v.superseded),
    },
    { name: "at", about: "When (UTC)", value: (v) => time(v.createdAt) },
  ]);
}

async function classificationFile({ id: studyId, keys, people }: PublishedStudy) {
  const results = await prisma.facetResult.findMany({
    where: { facet: { studyId } },
    orderBy: [{ facet: { order: "asc" } }, { facetId: "asc" }, { createdAt: "asc" }],
    include: {
      facet: { select: { name: true } },
      analysis: {
        select: {
          sourceId: true,
          classifications: {
            select: { facetId: true, value: true, category: { select: { name: true } } },
          },
        },
      },
    },
  });
  return csvFile("classification.csv", "Where every paper stands on every facet", results, [
    { name: "paper", about: PAPER, value: (r) => keys.get(r.analysis.sourceId) },
    { name: "facet", about: "The facet of the scheme", value: (r) => r.facet.name },
    {
      name: "outcome",
      about: Object.values(OUTCOME_WORDS).join(", "),
      value: (r) => OUTCOME_WORDS[r.outcome],
    },
    {
      name: "categories",
      about: "Its categories, or its concepts where the facet has no categories",
      value: (r) =>
        r.analysis.classifications
          .filter((c) => c.facetId === r.facetId)
          .flatMap((c) => c.category?.name ?? c.value ?? [])
          .join("; "),
    },
    {
      name: "set_by",
      about: "person: set by a person; confirmed: by the tool, and confirmed by a person; tool",
      value: (r) => (r.isManual ? "person" : r.checkedAt ? "confirmed" : "tool"),
    },
    { name: "person", about: "Who set or confirmed it", value: (r) => people.who(r.checkedBy) },
    {
      name: "read",
      about: "How much of the paper the tool read for it",
      value: (r) => r.basis && BASIS_WORDS[r.basis],
    },
    { name: "quote", about: "The words of the paper it rests on", value: (r) => r.quote },
    { name: "quote_found", about: FOUND, value: (r) => yesNo(r.quoteFound) },
    { name: "reasoning", about: "The model's reason", value: (r) => r.reasoning },
    {
      name: "missing_category",
      about: "The category the scheme lacks, where none fits",
      value: (r) => r.suggestion,
    },
    { name: "models", about: "The models that answered", value: (r) => r.models.join("; ") },
    { name: "note", about: "What a person noted", value: (r) => people.inWords(r.note) },
    { name: "run", about: "The run, as in runs.json", value: (r) => r.runId },
  ]);
}

/** The concepts of the open coding, with the category that people placed each in. */
async function conceptsFile({ id: studyId, keys }: PublishedStudy) {
  const [concepts, places] = await Promise.all([
    prisma.facetKeyword.findMany({
      where: { facet: { studyId } },
      orderBy: [{ facet: { order: "asc" } }, { facetId: "asc" }, { keyword: "asc" }, { id: "asc" }],
      include: {
        facet: { select: { name: true } },
        analysis: { select: { sourceId: true } },
      },
    }),
    prisma.facetKeywordMapping.findMany({
      where: { facet: { studyId }, status: "APPROVED" },
      select: { facetId: true, keyword: true, category: { select: { name: true } } },
    }),
  ]);
  const place = new Map(
    places.map((p) => [`${p.facetId}|${codeKey(p.keyword)}`, p.category?.name ?? null]),
  );
  return csvFile("concepts.csv", "Every concept found in a paper, and its category", concepts, [
    { name: "paper", about: PAPER, value: (c) => keys.get(c.analysis.sourceId) },
    { name: "facet", about: "The facet it was found for", value: (c) => c.facet.name },
    { name: "concept", about: "The concept, in the paper's own words", value: (c) => c.keyword },
    {
      name: "category",
      about:
        "The category people placed it in; empty where they left it out or have not yet decided",
      value: (c) => place.get(`${c.facetId}|${codeKey(c.keyword)}`),
    },
    { name: "quote", about: "The words of the paper it was taken from", value: (c) => c.evidence },
    { name: "quote_found", about: FOUND, value: (c) => yesNo(c.quoteFound) },
    {
      name: "found_by",
      about: "The models that named it, or a person",
      value: (c) => (c.isManual ? "person" : c.models.join("; ")),
    },
  ]);
}

/** What two people decided on their own on facets, before their answers were compared. */
async function placingsFile({ id: studyId, keys, people }: PublishedStudy) {
  const [placings, categories] = await Promise.all([
    prisma.referenceClassification.findMany({
      where: { studyId },
      orderBy: { createdAt: "asc" },
      include: { facet: { select: { name: true } } },
    }),
    prisma.facetCategory.findMany({
      where: { facet: { studyId } },
      select: { id: true, name: true },
    }),
  ]);
  const name = new Map(categories.map((c) => [c.id, c.name]));
  return csvFile(
    "classification-readings.csv",
    "Where people placed papers on their own, to measure agreement",
    placings,
    [
      { name: "paper", about: PAPER, value: (p) => keys.get(p.sourceId) },
      { name: "facet", about: "The facet of the scheme", value: (p) => p.facet.name },
      {
        name: "person",
        about: "Who decided; Consensus: two together",
        value: (p) => people.who(p.rater),
      },
      {
        name: "outcome",
        about: "As in classification.csv",
        value: (p) => OUTCOME_WORDS[p.outcome],
      },
      {
        name: "categories",
        about: "The categories chosen",
        value: (p) => p.categoryIds.map((id) => name.get(id) ?? "a deleted category").join("; "),
      },
      { name: "note", about: "What the person noted", value: (p) => people.inWords(p.note) },
      { name: "seconds", about: "Time spent on the paper", value: (p) => p.seconds },
      { name: "at", about: "When (UTC)", value: (p) => time(p.createdAt) },
    ],
  );
}

/** Which papers were drawn for what, so that a draw can be checked with its seed. */
async function samplesFile({ id: studyId, keys }: PublishedStudy) {
  const [sets, draws, checks] = await Promise.all([
    prisma.reviewSet.findMany({
      where: { studyId },
      orderBy: { createdAt: "asc" },
      include: { papers: { orderBy: { position: "asc" } } },
    }),
    prisma.auditDraw.findMany({
      where: { studyId },
      orderBy: { createdAt: "asc" },
      include: { sources: { orderBy: { uploadedAt: "asc" }, select: { id: true } } },
    }),
    prisma.stabilityCheck.findMany({
      where: { studyId },
      orderBy: { createdAt: "asc" },
      include: { papers: { orderBy: { id: "asc" } } },
    }),
  ]);
  const word = (verdict: string | null) => verdict?.toLowerCase() ?? null;
  return csvFile(
    "samples.csv",
    "The papers that were drawn: to be read by people, to check exclusions, to be screened twice",
    [
      ...sets.flatMap((s) =>
        s.papers.map((p) => ({
          ...s,
          drawn: s.purpose === "SCREENING" ? "read by people" : "classified by people",
          paper: p.sourceId,
          first: null as string | null,
          second: null as string | null,
        })),
      ),
      ...draws.flatMap((d) =>
        d.sources.map((p) => ({
          ...d,
          drawn: "exclusions checked",
          name: null,
          population: d.populationSize,
          paper: p.id,
          first: null,
          second: null,
        })),
      ),
      ...checks.flatMap((c) =>
        c.papers.map((p) => ({
          ...c,
          drawn: "screened twice",
          name: null,
          population: c.passedOnPopulation + c.excludedPopulation,
          paper: p.sourceId,
          first: word(p.firstVerdict),
          second: word(p.secondVerdict),
        })),
      ),
    ],
    [
      { name: "drawn_for", about: "What the sample was drawn for", value: (s) => s.drawn },
      { name: "name", about: "Its name in the study", value: (s) => s.name },
      { name: "drawn_at", about: "When (UTC)", value: (s) => time(s.createdAt) },
      { name: "population", about: "The papers it was drawn from", value: (s) => s.population },
      {
        name: "seed",
        about: "Seed of the draw, where there was one",
        value: (s) => s.seed,
      },
      {
        name: "paper",
        about: `${PAPER}, in the order to read them`,
        value: (s) => keys.get(s.paper),
      },
      { name: "first_verdict", about: "Screened twice: the first verdict", value: (s) => s.first },
      { name: "second_verdict", about: "Screened twice: the second", value: (s) => s.second },
    ],
  );
}

async function snowballingFile({ id: studyId, keys, people }: PublishedStudy) {
  const candidates = await prisma.snowballCandidate.findMany({
    where: { round: { studyId } },
    orderBy: [{ round: { number: "asc" } }, { title: "asc" }, { id: "asc" }],
    include: {
      round: { select: { number: true } },
      links: { select: { direction: true, seed: { select: { sourceId: true } } } },
    },
  });
  const STATES: Record<string, string> = {
    OPEN: "not looked at",
    KNOWN: "in the study before",
    LEFT_OUT: "left out",
    TAKEN: "taken into the screening",
  };
  const through = (candidate: (typeof candidates)[number], direction: string) =>
    candidate.links
      .filter((l) => l.direction === direction)
      .flatMap((l) => keys.get(l.seed.sourceId) ?? [])
      .join("; ");
  return csvFile(
    "snowballing.csv",
    "Every paper found through the references and citations of included papers",
    candidates,
    [
      { name: "round", about: "The round that found it", value: (c) => c.round.number },
      { name: "title", about: "Its title", value: (c) => c.title },
      { name: "authors", about: "Its authors", value: (c) => c.authors.join("; ") },
      { name: "year", about: "Year of publication", value: (c) => c.year },
      { name: "doi", about: "Its DOI", value: (c) => c.doi },
      {
        name: "referenced_by",
        about: "Backward: the included papers that have it in their references",
        value: (c) => through(c, "BACKWARD"),
      },
      {
        name: "cites",
        about: "Forward: the included papers that it cites",
        value: (c) => through(c, "FORWARD"),
      },
      { name: "outcome", about: Object.values(STATES).join(", "), value: (c) => STATES[c.state] },
      { name: "reason", about: "Why it was left out", value: (c) => people.inWords(c.reason) },
      { name: "person", about: "Who left it out", value: (c) => people.who(c.decidedBy) },
      {
        name: "paper",
        about: "Its key in papers.csv, where it is part of the study",
        value: (c) => c.sourceId && keys.get(c.sourceId),
      },
    ],
  );
}

async function changesFile({ id: studyId, people }: PublishedStudy) {
  const changes = await prisma.schemeChange.findMany({
    where: { studyId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return csvFile("scheme-changes.csv", "How the classification scheme came about", changes, [
    { name: "at", about: "When (UTC)", value: (c) => time(c.createdAt) },
    { name: "facet", about: "The facet", value: (c) => c.facetName },
    { name: "change", about: "What was changed", value: (c) => people.inWords(c.summary) },
    { name: "reason", about: "Why", value: (c) => people.inWords(c.reason) },
    { name: "person", about: "Who changed it", value: (c) => people.who(c.createdBy) },
    { name: "undone_at", about: "When it was undone, if it was", value: (c) => time(c.undoneAt) },
  ]);
}

async function fixedSetupsFile({ id: studyId, people }: PublishedStudy) {
  const fixes = await prisma.fixedSetup.findMany({
    where: { studyId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const models = (config: unknown) =>
    ((config as { models?: { model?: string }[] } | null)?.models ?? [])
      .map((m) => m.model)
      .join("; ");
  return csvFile(
    "fixed-setups.csv",
    "The set-up of the screening that the study fixed, to compare every run with",
    fixes,
    [
      { name: "fixed_at", about: "When it was fixed (UTC)", value: (f) => time(f.createdAt) },
      {
        name: "run",
        about: "The run whose set-up it is, as in runs.json, which has the set-up in full",
        value: (f) => f.runId,
      },
      {
        name: "taken_from",
        about:
          "The study it was fixed in, when this study took it over: the screening was measured there",
        value: (f) => f.takenFrom,
      },
      { name: "models", about: "Its models", value: (f) => models(f.config) },
      {
        name: "prompts",
        about: "The fingerprint of the wording of its prompts",
        value: (f) => (f.config as { promptFingerprint?: string } | null)?.promptFingerprint,
      },
      { name: "note", about: "What was noted about it", value: (f) => people.inWords(f.note) },
      { name: "person", about: "Who fixed it", value: (f) => people.who(f.fixedBy) },
      {
        name: "until",
        about:
          "When it stopped to count: it was lifted, or another one took its place; empty while it counts",
        value: (f) => time(f.liftedAt),
      },
    ],
  );
}

/** All of these files that have something in them, the papers apart. */
export async function recordFiles(study: PublishedStudy): Promise<PackageFile[]> {
  const files = await Promise.all([
    decisionsFile(study),
    votesFile(study),
    classificationFile(study),
    conceptsFile(study),
    placingsFile(study),
    samplesFile(study),
    snowballingFile(study),
    changesFile(study),
    fixedSetupsFile(study),
  ]);
  return files.filter((file) => file.rows);
}
