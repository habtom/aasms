import { prisma } from "@/lib/db";

/** What every screening sends along with a paper, in the order of the study's parameters. */
export interface StudyCriteria {
  researchQuestions: string[];
  inclusionCriteria: string[];
  exclusionCriteria: string[];
}

/** A screening that cannot start, with the words for the person who asked for it. */
export class ScreeningError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const NO_CRITERIA =
  "The study has no inclusion or exclusion criteria yet. Write them under Parameters and save them first.";

/** The study's criteria; without any there is nothing to ask, and no screening starts. */
export async function criteriaOf(studyId: string): Promise<StudyCriteria> {
  const study = await prisma.study.findUnique({
    where: { id: studyId },
    select: {
      researchQuestions: { orderBy: { order: "asc" }, select: { question: true } },
      parameters: {
        select: {
          inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
          exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
        },
      },
    },
  });
  if (!study) throw new ScreeningError("Study not found", 404);
  const criteria = {
    researchQuestions: study.researchQuestions.map((rq) => rq.question),
    inclusionCriteria: study.parameters?.inclusionCriteria.map((c) => c.criterion) ?? [],
    exclusionCriteria: study.parameters?.exclusionCriteria.map((c) => c.criterion) ?? [],
  };
  if (criteria.inclusionCriteria.length + criteria.exclusionCriteria.length === 0) {
    throw new ScreeningError(NO_CRITERIA, 409);
  }
  return criteria;
}
