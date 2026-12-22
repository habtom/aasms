import { prisma } from "@/lib/db";
import { personLabel } from "@/lib/current-user";
import {
  actionRatio,
  METHOD_ACTIONS,
  METHOD_KEYS,
  rubricScores,
  VALIDITY_KINDS,
} from "@/lib/method-checklist";
import { methodFacts } from "./facts";

/** The checklist as it stands: what the data show, and what the people of the study say. */
export async function methodChecklist(studyId: string) {
  const [study, facts, notes] = await Promise.all([
    prisma.study.findUnique({ where: { id: studyId }, select: { title: true, status: true } }),
    methodFacts(studyId),
    prisma.methodNote.findMany({ where: { studyId } }),
  ]);
  if (!study || !facts) return null;
  const said = new Map(notes.map((n) => [n.key, n]));
  const written = VALIDITY_KINDS.filter((k) => said.get(k.key)?.note?.trim());

  const actions = METHOD_ACTIONS.map((action) => {
    const own = said.get(action.key);
    const evidence =
      action.key === "validity"
        ? written.length > 0
          ? `Written about: ${written.map((k) => k.label.toLowerCase()).join(", ")}`
          : null
        : (facts.actions[action.key] ?? null);
    return {
      ...action,
      evidence,
      /** What a person said; null leaves it to the data */
      said: own?.done ?? null,
      taken: own?.done ?? evidence !== null,
      note: own?.note ?? null,
      by: personLabel(own?.updatedBy),
    };
  });
  const taken = new Set(actions.filter((a) => a.taken).map((a) => a.key));
  return {
    study,
    actions,
    taken: taken.size,
    ratio: actionRatio(taken),
    scores: rubricScores(taken),
    validity: VALIDITY_KINDS.map((kind) => ({
      ...kind,
      facts: facts.validity[kind.key] ?? [],
      note: said.get(kind.key)?.note ?? "",
    })),
  };
}
export type MethodChecklist = NonNullable<Awaited<ReturnType<typeof methodChecklist>>>;

/** Stores what a person says about an action or a kind of validity. */
export async function saveMethodNote(
  studyId: string,
  key: string,
  input: { done?: boolean | null; note?: string | null },
  by: string | null,
) {
  if (!METHOD_KEYS.has(key)) return null;
  const data = {
    ...(input.done !== undefined && { done: input.done }),
    ...(input.note !== undefined && { note: input.note?.trim() || null }),
    updatedBy: by,
  };
  return prisma.methodNote.upsert({
    where: { studyId_key: { studyId, key } },
    create: { studyId, key, ...data },
    update: data,
  });
}
