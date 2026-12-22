import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { KIND_WORDS, type FacetKind } from "@/lib/facet-library";
import { noteChange } from "./changes";
import { facetVersion } from "./scheme";
import { ClassificationError } from "./types";

type Tx = Prisma.TransactionClient;

export const facetInputSchema = z.object({
  name: z.string().trim().min(1, "The facet needs a name").max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  kind: z.enum(["one", "several", "concepts", "record"]),
  required: z.boolean().default(true),
  metadataField: z.enum(["publicationDate", "venueType", "venue"]).nullable().optional(),
  metadataTransform: z.enum(["year", "month"]).nullable().optional(),
  standardKey: z.string().max(100).nullable().optional(),
  researchQuestionIds: z.array(z.string()).default([]),
  categories: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().trim().min(1, "Every category needs a name").max(200),
        description: z.string().trim().max(4000).nullable().optional(),
        standardKey: z.string().max(100).nullable().optional(),
      }),
    )
    .max(200)
    .default([]),
});
export type FacetInput = z.infer<typeof facetInputSchema>;

/** A change that would take papers their place: the person has to agree first. */
export class NeedsConsent extends ClassificationError {
  constructor(
    message: string,
    readonly papers: number,
  ) {
    super(message, 409);
  }
}

export const kindOf = (facet: {
  type: string;
  multiple: boolean;
  metadataField: string | null;
}): FacetKind =>
  facet.type !== "CLOSED"
    ? "concepts"
    : facet.metadataField
      ? "record"
      : facet.multiple
        ? "several"
        : "one";

const papersWord = (n: number) => `${n} ${n === 1 ? "paper" : "papers"}`;

/** Creates a facet, or changes one. `force`: papers may lose their place by it. */
export async function saveFacet(
  studyId: string,
  facetId: string | null,
  input: FacetInput,
  { force = false, by = null }: { force?: boolean; by?: string | null } = {},
): Promise<string> {
  const names = input.categories.map((c) => c.name.toLowerCase());
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice) throw new ClassificationError(`Two categories are called "${twice}".`);
  if (input.kind === "record" && !input.metadataField) {
    throw new ClassificationError("Choose the field of the record.");
  }
  const questions = await prisma.researchQuestion.findMany({
    where: { studyId, id: { in: input.researchQuestionIds } },
    select: { id: true },
  });
  const record = input.kind === "record";
  const fields = {
    name: input.name,
    description: input.description || null,
    required: input.required,
    multiple: input.kind === "several",
    metadataField: record ? input.metadataField : null,
    metadataTransform:
      record && input.metadataField === "publicationDate"
        ? (input.metadataTransform ?? "year")
        : null,
    standardKey: input.standardKey ?? null,
  };

  return prisma.$transaction(async (tx) => {
    if (!facetId) {
      const last = await tx.facet.aggregate({ where: { studyId }, _max: { order: true } });
      const created = await tx.facet.create({
        data: {
          ...fields,
          studyId,
          type: input.kind === "concepts" ? "OPEN" : "CLOSED",
          order: (last._max.order ?? -1) + 1,
          categories:
            input.kind === "concepts"
              ? undefined
              : {
                  create: input.categories.map((c, order) => ({
                    name: c.name,
                    description: c.description || null,
                    standardKey: c.standardKey ?? null,
                    order,
                  })),
                },
          researchQuestions: {
            create: questions.map((q) => ({ researchQuestionId: q.id })),
          },
        },
        select: { id: true },
      });
      await noteChange(tx, {
        studyId,
        facetId: created.id,
        facetName: input.name,
        action: "facet",
        summary:
          `New facet "${input.name}" (${KIND_WORDS[input.kind].label.toLowerCase()})` +
          (input.kind !== "concepts" && input.categories.length > 0
            ? `: ${input.categories.map((c) => c.name).join(", ")}`
            : ""),
        by,
      });
      return created.id;
    }

    const before = await tx.facet.findFirst({
      where: { id: facetId, studyId },
      include: { categories: true },
    });
    if (!before) throw new ClassificationError("Facet not found", 404);
    const concepts = input.kind === "concepts";
    const summary = changesInWords(before, input);
    if ((before.type !== "CLOSED") !== concepts) {
      await dropResults(tx, facetId, force, before.name);
      await tx.facetCategory.deleteMany({ where: { facetId } });
      before.categories = [];
    }
    await tx.facet.update({
      where: { id: facetId },
      data: {
        ...fields,
        // A coded facet keeps its categories, which the coding page manages
        type: concepts ? (before.type === "OPEN_CODED" ? "OPEN_CODED" : "OPEN") : "CLOSED",
        researchQuestions: {
          deleteMany: {},
          create: questions.map((q) => ({ researchQuestionId: q.id })),
        },
      },
    });
    if (!concepts) await saveCategories(tx, facetId, before.categories, input.categories, force);
    if (summary) {
      await noteChange(tx, {
        studyId,
        facetId,
        facetName: input.name,
        action: "facet",
        summary,
        by,
      });
    }
    return facetId;
  });
}

/** What a new version of a facet changes, in words; empty when nothing the scheme says. */
export function changesInWords(
  before: {
    name: string;
    description: string | null;
    type: string;
    multiple: boolean;
    metadataField: string | null;
    required: boolean;
    categories: { id: string; name: string; description: string | null }[];
  },
  after: FacetInput,
): string {
  const words: string[] = [];
  if (before.name !== after.name) words.push(`"${before.name}" is now called "${after.name}"`);
  if ((before.description ?? "") !== (after.description ?? "")) words.push("new question");
  if (kindOf(before) !== after.kind) {
    words.push(`now: ${KIND_WORDS[after.kind].label.toLowerCase()}`);
  }
  if (before.required !== after.required) {
    words.push(after.required ? "every paper needs a value" : "not every paper needs a value");
  }
  if (after.kind !== "concepts") {
    const old = new Map(before.categories.map((c) => [c.id, c]));
    const added = after.categories.filter((c) => !c.id || !old.has(c.id));
    const kept = after.categories.filter((c) => c.id && old.has(c.id));
    const removed = before.categories.filter((c) => !kept.some((k) => k.id === c.id));
    if (added.length > 0) words.push(`added ${added.map((c) => `"${c.name}"`).join(", ")}`);
    if (removed.length > 0) words.push(`removed ${removed.map((c) => `"${c.name}"`).join(", ")}`);
    for (const c of kept) {
      const was = old.get(c.id!)!;
      if (was.name !== c.name) words.push(`"${was.name}" is now "${c.name}"`);
      if ((was.description ?? "") !== (c.description ?? "")) {
        words.push(`new definition of "${c.name}"`);
      }
    }
  }
  const text = words.join("; ");
  return text && text[0].toUpperCase() + text.slice(1);
}

/**
 * Puts the papers of one category into another and removes it. Their answers stay valid:
 * what was true of the one category is true of the two together.
 */
export async function mergeCategories(
  studyId: string,
  facetId: string,
  input: { from: string; into: string; reason?: string | null },
  by: string | null,
) {
  await prisma.$transaction(async (tx) => {
    const load = () =>
      tx.facet.findFirst({
        where: { id: facetId, studyId, type: "CLOSED" },
        include: { categories: { orderBy: { order: "asc" } } },
      });
    const facet = await load();
    const from = facet?.categories.find((c) => c.id === input.from);
    const into = facet?.categories.find((c) => c.id === input.into);
    if (!facet || !from || !into || from.id === into.id) {
      throw new ClassificationError("Choose two different categories of the facet.", 409);
    }
    const old = facetVersion(facet);
    const already = await tx.classification.findMany({
      where: { facetId, categoryId: into.id },
      select: { analysisId: true },
    });
    await tx.classification.deleteMany({
      where: {
        facetId,
        categoryId: from.id,
        analysisId: { in: already.map((c) => c.analysisId) },
      },
    });
    const { count } = await tx.classification.updateMany({
      where: { facetId, categoryId: from.id },
      data: { categoryId: into.id },
    });
    await tx.facetCategory.delete({ where: { id: from.id } });
    await tx.facetResult.updateMany({
      where: { facetId, facetVersion: old },
      data: { facetVersion: facetVersion((await load())!) },
    });
    await noteChange(tx, {
      studyId,
      facetId,
      facetName: facet.name,
      action: "merge",
      summary: `"${from.name}" merged into "${into.name}" (${papersWord(count)} moved)`,
      reason: input.reason,
      by,
    });
  });
}

async function saveCategories(
  tx: Tx,
  facetId: string,
  before: { id: string; name: string }[],
  categories: FacetInput["categories"],
  force: boolean,
) {
  const known = new Set(before.map((c) => c.id));
  const kept = new Set(categories.flatMap((c) => (c.id && known.has(c.id) ? [c.id] : [])));
  const removed = before.filter((c) => !kept.has(c.id));
  if (removed.length > 0) {
    const ids = removed.map((c) => c.id);
    const used = await tx.classification.findMany({
      where: { facetId, categoryId: { in: ids } },
      distinct: ["analysisId"],
      select: { analysisId: true },
    });
    if (used.length > 0 && !force) {
      throw new NeedsConsent(
        `${papersWord(used.length)} would lose ${removed.length === 1 ? `the category "${removed[0].name}"` : "their category"}. The next run classifies them again on this facet.`,
        used.length,
      );
    }
    await tx.classification.deleteMany({ where: { facetId, categoryId: { in: ids } } });
    await tx.facetCategory.deleteMany({ where: { id: { in: ids } } });
    // A paper with another category left keeps its answer; the others are open again
    await tx.facetResult.deleteMany({
      where: {
        facetId,
        analysisId: { in: used.map((u) => u.analysisId) },
        analysis: { classifications: { none: { facetId } } },
      },
    });
  }
  // Two categories may swap their names: no name is taken while the new ones are set
  for (const id of kept) {
    await tx.facetCategory.update({ where: { id }, data: { name: `\u2060${id}` } });
  }
  for (const [order, c] of categories.entries()) {
    const data = {
      name: c.name,
      description: c.description || null,
      standardKey: c.standardKey ?? null,
      order,
    };
    if (c.id && kept.has(c.id)) {
      await tx.facetCategory.update({ where: { id: c.id }, data });
    } else {
      await tx.facetCategory.create({ data: { ...data, facetId } });
    }
  }
}

/** Removes everything found on a facet, after consent where there is something. */
async function dropResults(tx: Tx, facetId: string, force: boolean, name: string) {
  const papers = await tx.facetResult.count({ where: { facetId } });
  if (papers > 0 && !force) {
    throw new NeedsConsent(
      `What was found on "${name}" for ${papersWord(papers)} would be lost.`,
      papers,
    );
  }
  await tx.classification.deleteMany({ where: { facetId } });
  await tx.facetResult.deleteMany({ where: { facetId } });
  await tx.facetKeyword.deleteMany({ where: { facetId } });
  await tx.facetKeywordMapping.deleteMany({ where: { facetId } });
}

export async function deleteFacet(
  studyId: string,
  facetId: string,
  { force = false, by = null }: { force?: boolean; by?: string | null } = {},
) {
  await prisma.$transaction(async (tx) => {
    const facet = await tx.facet.findFirst({ where: { id: facetId, studyId } });
    if (!facet) throw new ClassificationError("Facet not found", 404);
    await dropResults(tx, facetId, force, facet.name);
    await tx.facet.delete({ where: { id: facetId } });
    await noteChange(tx, {
      studyId,
      facetId: null,
      facetName: facet.name,
      action: "facet",
      summary: `Facet "${facet.name}" removed`,
      by,
    });
  });
}

/** Puts the facets into the order of the list. */
export async function orderFacets(studyId: string, ids: string[]) {
  await prisma.$transaction(
    ids.map((id, order) => prisma.facet.updateMany({ where: { id, studyId }, data: { order } })),
  );
}

/** The facets as the pages list them. */
export async function listFacets(studyId: string) {
  const facets = await prisma.facet.findMany({
    where: { studyId },
    include: {
      categories: { orderBy: { order: "asc" } },
      researchQuestions: { include: { researchQuestion: true } },
    },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
  return facets.map(({ researchQuestions, ...facet }) => ({
    ...facet,
    kind: kindOf(facet),
    researchQuestionIds: researchQuestions.map((l) => l.researchQuestionId),
    researchQuestions: researchQuestions.map(({ researchQuestion: q }) => ({
      id: q.id,
      question: q.question,
      order: q.order,
    })),
  }));
}
export type ListedFacet = Awaited<ReturnType<typeof listFacets>>[number];
