/**
 * The research type by the decision table of Petersen et al. (2015, Table 7), for people
 * who fill in its six conditions. The same rules as in the python service
 * (src/services/research_type.py), which applies them to the models' answers.
 */

export const RESEARCH_TYPE = "research-type";

export const CONDITIONS = [
  {
    key: "practice",
    label: "Used in practice",
    text: "Practitioners used it, in industry or in real operation, and the paper reports on that use.",
  },
  {
    key: "novel",
    label: "Novel solution",
    text: "The paper presents a solution of its own that is new or a significant extension.",
  },
  {
    key: "empirical",
    label: "Empirical evaluation",
    text: "An experiment, case study, survey, measurements or a comparison with results.",
  },
  {
    key: "framework",
    label: "Conceptual framework",
    text: "The contribution structures the field, for example as a taxonomy.",
  },
  {
    key: "opinion",
    label: "Opinion",
    text: "The contribution is the authors' opinion, without research methods or related work.",
  },
  {
    key: "experience",
    label: "Authors' experience",
    text: "The contribution is what the authors experienced themselves in practice.",
  },
] as const;

export type ConditionKey = (typeof CONDITIONS)[number]["key"];
export type Conditions = Partial<Record<ConditionKey, boolean | null>>;

/** The condition values each type needs; a condition that is not named does not matter. */
export const RULES: Record<string, Conditions> = {
  evaluation: { practice: true, empirical: true, opinion: false },
  solution: { novel: true, empirical: false, opinion: false },
  experience: { practice: true, novel: false, empirical: false, opinion: false, experience: true },
  validation: { practice: false, empirical: true, opinion: false },
  philosophical: {
    practice: false,
    novel: false,
    empirical: false,
    framework: true,
    opinion: false,
    experience: false,
  },
  opinion: {
    practice: false,
    novel: false,
    empirical: false,
    framework: false,
    opinion: true,
    experience: false,
  },
};

/** The type the conditions give, and the types still possible while some are open. */
export function researchType(answers: Conditions): { type: string | null; possible: string[] } {
  const possible: string[] = [];
  for (const [name, rule] of Object.entries(RULES)) {
    const values = Object.entries(rule).map(
      ([key, wanted]) => [answers[key as ConditionKey] ?? null, wanted] as const,
    );
    if (values.every(([value, wanted]) => value === wanted))
      return { type: name, possible: [name] };
    if (values.every(([value, wanted]) => value === null || value === wanted)) possible.push(name);
  }
  return { type: null, possible };
}
