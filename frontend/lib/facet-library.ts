/**
 * Facets that most mapping studies need, ready to add to a scheme. Research and
 * contribution types and the reading for keywords come from Petersen et al. (2008), the
 * research types there from Wieringa et al. (2006); the methods from Petersen et al. (2015).
 */
import { RESEARCH_TYPE } from "@/lib/research-type";

export type FacetKind = "one" | "several" | "concepts" | "record";

export const KIND_WORDS: Record<FacetKind, { label: string; text: string }> = {
  one: { label: "One category", text: "Every paper belongs to one of the categories." },
  several: {
    label: "Several categories",
    text: "A paper may belong to more than one, for example if it covers two domains.",
  },
  concepts: {
    label: "Concepts, coded later",
    text:
      "The papers' own words are collected first; you then group them into categories " +
      "(keywording, open coding).",
  },
  record: {
    label: "From the record",
    text: "Taken from the year or venue of the record, without asking a model.",
  },
};

export interface LibraryFacet {
  key: string;
  name: string;
  description: string;
  kind: FacetKind;
  required: boolean;
  categories: { name: string; description: string; standardKey?: string }[];
  /** What it is for, shown before it is added */
  about: string;
}

export const FACET_LIBRARY: LibraryFacet[] = [
  {
    key: RESEARCH_TYPE,
    name: "Research type",
    description: "What kind of research does the paper report?",
    kind: "one",
    required: true,
    about:
      "The six research types of Wieringa et al. The models answer six yes or no questions " +
      "about the paper, and the type follows by the decision table of Petersen et al. (2015).",
    categories: [
      {
        name: "Evaluation research",
        standardKey: "evaluation",
        description:
          "Used in practice, in industry or real operation, and studied there with a research method.",
      },
      {
        name: "Solution proposal",
        standardKey: "solution",
        description:
          "A new or significantly extended solution, shown by an example or argument but not evaluated empirically.",
      },
      {
        name: "Validation research",
        standardKey: "validation",
        description:
          "Evaluated empirically but not in practice: by an experiment, a simulation, a benchmark or a prototype in the laboratory.",
      },
      {
        name: "Philosophical paper",
        standardKey: "philosophical",
        description: "Structures the field in a new way, for example by a taxonomy or a framework.",
      },
      {
        name: "Opinion paper",
        standardKey: "opinion",
        description:
          "What the authors think of something or how it should be done, without a research method.",
      },
      {
        name: "Experience paper",
        standardKey: "experience",
        description: "What the authors did in practice themselves, and how it went.",
      },
    ],
  },
  {
    key: "contribution-type",
    name: "Contribution type",
    description: "What is the paper's main contribution?",
    kind: "one",
    required: true,
    about: "What the paper adds, after the contribution facet of Petersen et al. (2008).",
    categories: [
      { name: "Method", description: "A way to do something: a technique, an algorithm, rules." },
      {
        name: "Model",
        description:
          "A representation to reason with: an architecture, a formal or conceptual model.",
      },
      { name: "Process", description: "Activities and their order, to reach a goal." },
      { name: "Tool", description: "Software to use: a prototype, a framework, a library." },
      { name: "Metric", description: "A way to measure: a metric, a benchmark, a data set." },
    ],
  },
  {
    key: "research-method",
    name: "Research method",
    description: "Which research methods does the paper use to evaluate its contribution?",
    kind: "several",
    required: true,
    about: "The methods behind validation and evaluation research, after Petersen et al. (2015).",
    categories: [
      {
        name: "Laboratory experiment",
        description: "Measured under controlled conditions, for example on benchmarks.",
      },
      { name: "Simulation", description: "Run in a simulated environment." },
      { name: "Prototyping", description: "Built and shown to work, without measurements." },
      { name: "Mathematical analysis", description: "Proved or derived formally." },
      { name: "Case study in academia", description: "Applied to a case, but not in practice." },
      { name: "Industrial case study", description: "Studied in its real context in practice." },
      {
        name: "Experiment with practitioners",
        description: "A controlled experiment whose participants are practitioners.",
      },
      {
        name: "Survey among practitioners",
        description: "Questionnaires or interviews with practitioners.",
      },
      {
        name: "Action research",
        description: "The researchers take part in solving a real problem.",
      },
      { name: "Ethnography", description: "Practitioners observed at their work over time." },
      { name: "No empirical method", description: "Nothing is measured, observed or proved." },
    ],
  },
  {
    key: "topic",
    name: "Topic",
    description:
      "Which concepts, in the paper's own words, say what it contributes to the topic of the study and in which context?",
    kind: "concepts",
    required: true,
    about:
      "Keywording after Petersen et al. (2008): the concepts are read from the abstracts, and " +
      "from introduction and conclusion where the abstract says too little. You group them " +
      "into the categories of the map.",
    categories: [],
  },
];
