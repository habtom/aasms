/**
 * What the study's own data say about its method: for each action of the checklist, what
 * was done as far as the tool can see it, and figures to discuss validity with. An action
 * without a line here is one that only the people of the study can know about.
 */
import { kappaFigure } from "@/lib/agreement";
import { prisma } from "@/lib/db";
import { RESEARCH_TYPE } from "@/lib/research-type";
import { INCLUDED_WHERE } from "@/lib/source-groups";
import { searchCheck } from "@/lib/services/screening/search-check";
import { getStudyFlow } from "@/lib/services/analysis/flow-service";
import { disagreements, kappaText, reliability, type Comparison } from "./reliability";

export interface MethodFacts {
  /** What was done, per action; absent when the data show nothing */
  actions: Record<string, string>;
  /** Figures to discuss each kind of validity with */
  validity: Record<string, string[]>;
}

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const share = (part: number, whole: number) =>
  `${part} of ${whole} (${Math.round((part / whole) * 100)}%)`;
const nameOf = (c: Comparison) =>
  c.second === null ? `${c.first} and the tool` : `${c.first} and ${c.second}`;
const agreementLine = (c: Comparison) =>
  `${c.what}: ${nameOf(c)} on ${some(c.papers, "paper")}, kappa ${kappaText(c.kappa)}`;
/** "kappa 0.61 to 0.85" over several comparisons; the table of agreement has each. */
const kappaRange = (list: Comparison[]) => {
  const values = list.map((c) => c.kappa.value).sort((a, b) => a - b);
  const [low, high] = [kappaFigure(values[0]), kappaFigure(values.at(-1)!)];
  return low === high ? `kappa ${kappaText(list[0].kappa)}` : `kappa ${low} to ${high}`;
};
/** Who was compared, each pair once. */
const pairsIn = (list: Comparison[]) =>
  [...new Map(list.map((c) => [nameOf(c), c])).values()]
    .map((c) => `${nameOf(c)} on ${some(c.papers, "paper")}`)
    .join(", ");

export async function methodFacts(studyId: string): Promise<MethodFacts | null> {
  const included = { studyId, ...INCLUDED_WHERE };
  const [
    study,
    byHand,
    rounds,
    check,
    measured,
    differ,
    ruled,
    facets,
    typed,
    papers,
    placed,
    stability,
    runs,
    flow,
    venues,
    years,
  ] = await Promise.all([
    prisma.study.findUnique({
      where: { id: studyId },
      select: {
        motivation: true,
        _count: { select: { researchQuestions: true } },
        parameters: {
          select: {
            picoPopulation: true,
            picoIntervention: true,
            picoComparison: true,
            picoOutcome: true,
            _count: { select: { inclusionCriteria: true, exclusionCriteria: true } },
          },
        },
        searchProtocolEntries: { select: { database: true, searchString: true } },
      },
    }),
    prisma.source.count({ where: { studyId, importBatchId: null } }),
    prisma.snowballRound.findMany({
      where: { studyId, seeds: { some: { lookedUpAt: { not: null } } } },
      select: { backward: true, forward: true },
    }),
    searchCheck(studyId),
    reliability(studyId),
    disagreements(studyId),
    // Written by the decision rule for two reviewers: "Ada and Ben: D (include, exclude)"
    prisma.$queryRaw<{ papers: number }[]>`
      SELECT count(DISTINCT p."sourceId")::int AS papers
      FROM "PersonDecision" p JOIN "Source" s ON s.id = p."sourceId"
      WHERE s."studyId" = ${studyId} AND p.note ~ '^.+ and .+: [A-F] \\('`,
    prisma.facet.findMany({
      where: { studyId },
      select: {
        name: true,
        standardKey: true,
        metadataField: true,
        categories: { select: { description: true } },
      },
    }),
    prisma.source.count({ where: { ...included, venueType: { not: null } } }),
    prisma.source.count({ where: included }),
    prisma.facetResult.groupBy({
      by: ["quoteFound", "isManual"],
      where: {
        outcome: "ASSIGNED",
        basis: { not: "METADATA" },
        analysis: { source: { studyId } },
      },
      _count: { _all: true },
    }),
    prisma.stabilityCheck.count({ where: { studyId, status: "FINISHED" } }),
    prisma.screeningRun.count({ where: { studyId } }),
    getStudyFlow(studyId),
    prisma.source.groupBy({ by: ["venue"], where: { ...included, venue: { not: null } } }),
    prisma.source.aggregate({
      where: { ...included, publicationDate: { not: null } },
      _min: { publicationDate: true },
      _max: { publicationDate: true },
    }),
  ]);
  if (!study) return null;

  const actions: Record<string, string> = {};
  const note = (key: string, text: string | false | null | undefined) => {
    if (text) actions[key] = text;
  };

  // Need for the map
  note("motivate", study.motivation?.trim() && "Written down under Parameters");
  note(
    "questions",
    study._count.researchQuestions > 0 && some(study._count.researchQuestions, "research question"),
  );

  // Study identification
  const directions = [
    rounds.some((r) => r.backward) && "backward",
    rounds.some((r) => r.forward) && "forward",
  ].filter(Boolean);
  note(
    "snowballing",
    rounds.length > 0 && `${some(rounds.length, "round")}, ${directions.join(" and ")}`,
  );
  const databases = [
    ...new Set([
      ...study.searchProtocolEntries.map((e) => e.database),
      ...flow.main.identified.filter((i) => i.label !== "Added by hand").map((i) => i.label),
    ]),
  ];
  note("database", databases.length > 0 && databases.join(", "));
  const pico = (
    [
      ["population", study.parameters?.picoPopulation],
      ["intervention", study.parameters?.picoIntervention],
      ["comparison", study.parameters?.picoComparison],
      ["outcome", study.parameters?.picoOutcome],
    ] as const
  ).flatMap(([name, text]) => (text?.trim() ? [name] : []));
  note("pico", pico.length > 0 && `Given: ${pico.join(", ")}`);
  const strings = new Map<string, Set<string>>();
  for (const e of study.searchProtocolEntries) {
    strings.set(e.database, (strings.get(e.database) ?? new Set()).add(e.searchString.trim()));
  }
  const variants = [...strings].filter(([, s]) => s.size > 1);
  note(
    "iterate",
    variants.length > 0 &&
      variants.map(([database, s]) => `${s.size} search strings for ${database}`).join(", "),
  );
  note(
    "test-set",
    check.summary &&
      `The search found ${share(check.summary.found, check.summary.known)} known papers`,
  );

  // Inclusion and exclusion
  const criteria =
    (study.parameters?._count.inclusionCriteria ?? 0) +
    (study.parameters?._count.exclusionCriteria ?? 0);
  const screening = measured.filter((c) => c.task === "screening");
  note(
    "objective-criteria",
    criteria > 0 &&
      screening.length > 0 &&
      `${some(criteria, "criterion", "criteria")}, tried by ${pairsIn(screening)}: ${kappaRange(screening)}`,
  );
  const people = screening.filter((c) => c.second !== null);
  note(
    "second-reviewer",
    people.length > 0 &&
      pairsIn(people) +
        (differ.differ > 0
          ? `; ${differ.settled} of ${differ.differ} disagreements discussed`
          : ""),
  );
  const byRule = ruled[0]?.papers ?? 0;
  note("decision-rules", byRule > 0 && `Applied to ${some(byRule, "paper")}`);

  // Extraction and classification
  const categories = facets.filter((f) => !f.metadataField).flatMap((f) => f.categories);
  const defined = categories.filter((c) => c.description?.trim()).length;
  note(
    "extraction-criteria",
    categories.length > 0 &&
      defined === categories.length &&
      `All ${categories.length} categories have a definition`,
  );
  const answers = placed.reduce((sum, p) => sum + p._count._all, 0);
  const byTool = placed.filter((p) => !p.isManual).reduce((sum, p) => sum + p._count._all, 0);
  note("obscure", byTool > 0 && "The models were not given the authors of the papers");
  const classified = measured.filter((c) => c.task === "classification");
  const second = classified.filter((c) => c.second !== null);
  const byOthers = second.length > 0 ? second : classified;
  note("second-extractor", byOthers.length > 0 && `${pairsIn(byOthers)}: ${kappaRange(byOthers)}`);
  const named = (key: string, words: RegExp) =>
    facets.find((f) => f.standardKey === key || words.test(f.name))?.name;
  const researchType = named(RESEARCH_TYPE, /research\s+(type|facet)/i);
  const researchMethod = named("research-method", /(research|evaluation)\s+method/i);
  note("research-type", researchType && `Facet "${researchType}"`);
  note("research-method", researchMethod && `Facet "${researchMethod}"`);
  note(
    "venue-type",
    papers > 0 && typed / papers >= 0.5 && `Known for ${share(typed, papers)} included papers`,
  );

  // Figures for the discussion of validity
  const quoted = placed.filter((p) => p.quoteFound).reduce((sum, p) => sum + p._count._all, 0);
  const missing = flow.main.textMissing + (flow.others?.textMissing ?? 0);
  const span = [years._min.publicationDate, years._max.publicationDate].map((d) =>
    d?.getUTCFullYear(),
  );
  const validity: MethodFacts["validity"] = {
    "validity:descriptive": [
      ...(answers > 0
        ? [
            `${share(quoted, answers)} answers of the classification rest on words that are in the paper.`,
            `${share(answers - byTool, answers)} answers were set by a person.`,
          ]
        : []),
    ],
    "validity:theoretical": [
      ...(check.summary
        ? [
            `The search found ${share(check.summary.found, check.summary.known)} papers known before.`,
          ]
        : []),
      ...(rounds.length > 0
        ? [`Snowballing: ${some(rounds.length, "round")}, ${directions.join(" and ")}.`]
        : []),
      ...measured.map((c) => `${agreementLine(c)}.`),
      ...(missing > 0 ? [`The full text of ${some(missing, "paper")} was not at hand.`] : []),
      ...(byHand > 0 ? [`${some(byHand, "paper")} came in by hand, not by a search.`] : []),
    ],
    "validity:generalizability": [
      ...(papers > 0
        ? [
            `${some(papers, "included paper")} from ${some(venues.length, "venue")}` +
              (span[0]
                ? `, published ${span[0] === span[1] ? "in" : `${span[0]} to`} ${span[1]}.`
                : "."),
          ]
        : []),
    ],
    "validity:interpretive": [
      ...(people.length + second.length > 0
        ? [
            `Decisions were made by ${[...new Set([...people, ...second].flatMap((c) => [c.first, c.second]))].join(", ")}.`,
          ]
        : []),
    ],
    "validity:repeatability": [
      ...(runs > 0
        ? [
            `${some(runs, "run")} of the models on record, each with its models, prompt version and criteria.`,
          ]
        : []),
      ...(stability > 0
        ? [`A sample was screened twice (${some(stability, "stability check")}).`]
        : []),
    ],
  };
  return { actions, validity };
}
