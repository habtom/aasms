/**
 * The checklist and the rubrics for mapping studies of Petersen, Vakkalanka and Kuzniarz
 * (2015), Tables 8 to 13: 26 actions a study can take to be reliable, five scores, and the
 * share of the actions taken. In their sample of 52 studies the median share was 33%, and
 * a quarter of the studies were above 40%.
 */

export type Phase =
  | "need"
  | "strategy"
  | "develop"
  | "evaluate"
  | "selection"
  | "extraction"
  | "scheme"
  | "validity";

export const PHASES: Record<Phase, { group: string; label: string }> = {
  need: { group: "Need for the map", label: "Need for the map" },
  strategy: { group: "Study identification", label: "Search strategy" },
  develop: { group: "Study identification", label: "Developing the search" },
  evaluate: { group: "Study identification", label: "Evaluating the search" },
  selection: { group: "Study identification", label: "Inclusion and exclusion" },
  extraction: { group: "Data extraction and classification", label: "Extraction process" },
  scheme: { group: "Data extraction and classification", label: "Classification scheme" },
  validity: { group: "Validity discussion", label: "Validity discussion" },
};

export interface MethodAction {
  key: string;
  phase: Phase;
  /** The action in the words of a report */
  label: string;
  /** What counts, and where to do it */
  hint: string;
  /** The page of the app where it is done; none for what happens outside */
  page?: "parameters" | "sources" | "read" | "screening" | "snowballing" | "classification";
}

export const METHOD_ACTIONS: MethodAction[] = [
  {
    key: "motivate",
    phase: "need",
    label: "Motivate the need and relevance",
    hint: "Why the map is needed and what earlier reviews leave open. Write it down under Parameters.",
    page: "parameters",
  },
  {
    key: "questions",
    phase: "need",
    label: "Define objectives and questions",
    hint: "The research questions under Parameters.",
    page: "parameters",
  },
  {
    key: "audience",
    phase: "need",
    label: "Consult with the target audience to define the questions",
    hint: "Talk the questions through with people who will use the map, and note with whom and when.",
  },
  {
    key: "snowballing",
    phase: "strategy",
    label: "Snowballing",
    hint: "Follow the references and citations of the included papers.",
    page: "snowballing",
  },
  {
    key: "manual",
    phase: "strategy",
    label: "Manual search",
    hint: "Go through the issues of key journals and proceedings, and note which and which years.",
  },
  {
    key: "database",
    phase: "strategy",
    label: "Database search",
    hint: "Import the results of a search in a database.",
    page: "sources",
  },
  {
    key: "pico",
    phase: "develop",
    label: "PICO",
    hint: "Population, intervention, comparison and outcome under Parameters.",
    page: "parameters",
  },
  {
    key: "experts",
    phase: "develop",
    label: "Consult librarians or experts",
    hint: "Have someone who knows the databases or the field look at the search string.",
  },
  {
    key: "iterate",
    phase: "develop",
    label: "Iteratively try to find more relevant papers",
    hint: "Try variants of the search string and keep each in the search protocol under Parameters.",
    page: "parameters",
  },
  {
    key: "known-keywords",
    phase: "develop",
    label: "Keywords from known papers",
    hint: "Take search terms from papers that must be found, and note which papers.",
  },
  {
    key: "standards",
    phase: "develop",
    label: "Use standards, encyclopedias and thesauri",
    hint: "Look the terms and their synonyms up, and note where.",
  },
  {
    key: "test-set",
    phase: "evaluate",
    label: "Test-set of known papers",
    hint: "Upload papers you know to be relevant; the search check tells which the search found.",
    page: "screening",
  },
  {
    key: "expert-evaluates",
    phase: "evaluate",
    label: "An expert evaluates the result",
    hint: "Show the list of papers to someone who knows the field and ask what is missing.",
  },
  {
    key: "key-authors",
    phase: "evaluate",
    label: "Search the web pages of key authors",
    hint: "The Snowballing page names the most active authors of the included papers.",
    page: "snowballing",
  },
  {
    key: "search-retest",
    phase: "evaluate",
    label: "Test-retest of the search",
    hint: "Repeat the search later or by another person and compare the results.",
  },
  {
    key: "objective-criteria",
    phase: "selection",
    label: "Identify objective criteria for the decision",
    hint: "Criteria tried on a sample until two people, or a person and the tool, agree on them.",
    page: "screening",
  },
  {
    key: "second-reviewer",
    phase: "selection",
    label: "Add another reviewer, resolve disagreements",
    hint: "Two people decide on the same papers on their own and discuss where they differ.",
    page: "read",
  },
  {
    key: "decision-rules",
    phase: "selection",
    label: "Decision rules",
    hint: "Apply a rule for what happens when two reviewers differ, under Read papers.",
    page: "read",
  },
  {
    key: "extraction-criteria",
    phase: "extraction",
    label: "Identify objective criteria for the decision",
    hint: "Every category has a definition, and every answer names the words it rests on.",
    page: "classification",
  },
  {
    key: "obscure",
    phase: "extraction",
    label: "Obscure information that could bias",
    hint: "The tool gives the models no authors and shows nobody another person's answers.",
    page: "classification",
  },
  {
    key: "second-extractor",
    phase: "extraction",
    label: "Add another reviewer, resolve disagreements",
    hint: "A second person classifies a sample on their own.",
    page: "classification",
  },
  {
    key: "extraction-retest",
    phase: "extraction",
    label: "Test-retest of the extraction",
    hint: "The same person classifies a sample again some weeks later, under a name of its own.",
    page: "classification",
  },
  {
    key: "research-type",
    phase: "scheme",
    label: "Research type",
    hint: "Add the facet from the library of the classification scheme.",
    page: "classification",
  },
  {
    key: "research-method",
    phase: "scheme",
    label: "Research method",
    hint: "Add the facet from the library of the classification scheme.",
    page: "classification",
  },
  {
    key: "venue-type",
    phase: "scheme",
    label: "Venue type",
    hint: "The import reads it from the record; correct it on a paper's page.",
    page: "sources",
  },
  {
    key: "validity",
    phase: "validity",
    label: "Discuss validity and limitations",
    hint: "Write about each kind of validity below.",
  },
];

export const TOTAL_ACTIONS = METHOD_ACTIONS.length;
export const SAMPLE_MEDIAN = 0.33;
export const SAMPLE_UPPER_QUARTER = 0.4;

export type RubricKey = "need" | "strategy" | "evaluation" | "extraction" | "validity";

export interface RubricScore {
  key: RubricKey;
  label: string;
  score: number;
  max: number;
  /** What the score means */
  meaning: string;
}

const RUBRICS: Record<RubricKey, { label: string; levels: string[] }> = {
  need: {
    label: "Need for review",
    levels: [
      "The study is not motivated or its goal is not stated",
      "Motivation and questions are given",
      "Motivation and questions are given and agreed with the target audience",
    ],
  },
  strategy: {
    label: "Choosing the search strategy",
    levels: ["Only one type of search", "Two types of search", "All three types of search"],
  },
  evaluation: {
    label: "Evaluation of the search",
    levels: [
      "No action to make the search or the inclusion and exclusion more reliable",
      "An action for the search or for the inclusion and exclusion, not for both",
      "At least one action for the search and one for the inclusion and exclusion",
      "All actions",
    ],
  },
  extraction: {
    label: "Extraction and classification",
    levels: [
      "No action to make the extraction more reliable",
      "At least one action to make the extraction more reliable",
      "The same, and research type and research method are classified",
      "All actions",
    ],
  },
  validity: {
    label: "Study validity",
    levels: ["No threats or limitations described", "Threats and limitations described"],
  },
};

const keysOf = (...phases: Phase[]) =>
  METHOD_ACTIONS.filter((a) => phases.includes(a.phase)).map((a) => a.key);

/** The five scores of Tables 9 to 13 for a set of actions taken. */
export function rubricScores(taken: ReadonlySet<string>): RubricScore[] {
  const all = (keys: string[]) => keys.every((k) => taken.has(k));
  const any = (keys: string[]) => keys.some((k) => taken.has(k));
  const search = keysOf("evaluate");
  const selection = keysOf("selection");
  const extraction = keysOf("extraction");
  const score: Record<RubricKey, number> = {
    need: !all(["motivate", "questions"]) ? 0 : taken.has("audience") ? 2 : 1,
    strategy: Math.max(0, keysOf("strategy").filter((k) => taken.has(k)).length - 1),
    evaluation: all([...search, ...selection]) ? 3 : Number(any(search)) + Number(any(selection)),
    extraction: !any(extraction)
      ? 0
      : all([...extraction, ...keysOf("scheme")])
        ? 3
        : all(["research-type", "research-method"])
          ? 2
          : 1,
    validity: taken.has("validity") ? 1 : 0,
  };
  return (Object.keys(RUBRICS) as RubricKey[]).map((key) => {
    const { label, levels } = RUBRICS[key];
    return {
      key,
      label,
      score: score[key],
      max: levels.length - 1,
      meaning: levels[score[key]],
    };
  });
}

export const actionRatio = (taken: ReadonlySet<string>) =>
  METHOD_ACTIONS.filter((a) => taken.has(a.key)).length / TOTAL_ACTIONS;

/** The kinds of validity to discuss (Petersen and Gencel 2013; Petersen et al. 2015, 3.6). */
export const VALIDITY_KINDS = [
  {
    key: "validity:descriptive",
    label: "Descriptive validity",
    question: "Were the papers described accurately and objectively?",
  },
  {
    key: "validity:theoretical",
    label: "Theoretical validity",
    question:
      "Did the study capture what it meant to? Papers that were missed, and bias in selecting and classifying them.",
  },
  {
    key: "validity:generalizability",
    label: "Generalizability",
    question: "How far do the results hold for the field, and beyond it?",
  },
  {
    key: "validity:interpretive",
    label: "Interpretive validity",
    question: "Do the conclusions follow from the data? Who draws them, and with what interest?",
  },
  {
    key: "validity:repeatability",
    label: "Repeatability",
    question: "Could someone else repeat the study from what is reported?",
  },
] as const;

export const METHOD_KEYS = new Set<string>([
  ...METHOD_ACTIONS.map((a) => a.key),
  ...VALIDITY_KINDS.map((k) => k.key),
]);
