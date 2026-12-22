import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { askPythonService } from "@/lib/api-utils/source-preparation";
import { codeKey, commonSpelling } from "@/lib/codes";
import { rebuildAssignments } from "./assignments";
import { noteChange, schemeChanges } from "./changes";
import { ClassificationError } from "./types";

/**
 * The open coding of a facet: the concepts found in the papers (the codes) are grouped
 * into categories by people. Every step is saved at once with everything that follows from
 * it, is on record, and can be undone.
 */

type Tx = Prisma.TransactionClient;

// Papers per step of the curve that shows whether new papers still bring new concepts
const PAPERS_PER_STEP = 10;

async function openFacet(tx: Tx | typeof prisma, studyId: string, facetId: string) {
  const facet = await tx.facet.findFirst({
    where: { id: facetId, studyId, type: { in: ["OPEN", "OPEN_CODED"] } },
    include: {
      categories: { orderBy: { order: "asc" } },
      study: {
        select: {
          title: true,
          researchQuestions: { orderBy: { order: "asc" }, select: { question: true } },
        },
      },
    },
  });
  if (!facet) throw new ClassificationError("There is no such facet with concepts to code.", 404);
  return facet;
}

/** Everything the coding page shows. */
export async function codingState(studyId: string, facetId: string) {
  const facet = await openFacet(prisma, studyId, facetId);
  const [concepts, mappings, results, history] = await Promise.all([
    prisma.facetKeyword.findMany({
      where: { facetId },
      orderBy: { createdAt: "asc" },
      select: {
        keyword: true,
        evidence: true,
        quoteFound: true,
        analysis: {
          select: { source: { select: { id: true, title: true, uploadedAt: true } } },
        },
      },
    }),
    prisma.facetKeywordMapping.findMany({ where: { facetId } }),
    prisma.facetResult.findMany({
      where: { facetId, outcome: { not: "FAILED" } },
      select: { analysis: { select: { source: { select: { id: true, uploadedAt: true } } } } },
    }),
    schemeChanges(studyId, facetId, 100),
  ]);
  const places = new Map(mappings.map((m) => [codeKey(m.keyword), m]));

  interface Code {
    spellings: string[];
    papers: Map<string, { title: string; quote: string | null; quoteFound: boolean | null }>;
  }
  const codes = new Map<string, Code>();
  for (const c of concepts) {
    const key = codeKey(c.keyword);
    if (!key) continue;
    const code: Code = codes.get(key) ?? { spellings: [], papers: new Map() };
    code.spellings.push(c.keyword);
    const { id, title } = c.analysis.source;
    if (!code.papers.has(id) || (!code.papers.get(id)!.quote && c.evidence)) {
      code.papers.set(id, { title, quote: c.evidence, quoteFound: c.quoteFound });
    }
    codes.set(key, code);
  }

  const categoryPapers = new Map<string, Set<string>>();
  const list = [...codes].map(([key, code]) => {
    const place = places.get(key);
    const placed = place?.status === "APPROVED" && place.categoryId ? place.categoryId : null;
    if (placed) {
      const papers = categoryPapers.get(placed) ?? new Set<string>();
      for (const id of code.papers.keys()) papers.add(id);
      categoryPapers.set(placed, papers);
    }
    const category = facet.categories.find((c) => c.id === place?.categoryId);
    return {
      key,
      label: commonSpelling(code.spellings),
      spellings: [...new Set(code.spellings)].sort(),
      papers: [...code.papers].map(([id, p]) => ({ id, ...p })),
      state: placed
        ? ("placed" as const)
        : place?.status === "REJECTED"
          ? ("discarded" as const)
          : ("open" as const),
      categoryId: placed,
      suggestion:
        place?.status === "PENDING" && (category || place.proposedCategoryName)
          ? {
              categoryId: category?.id ?? null,
              name: category?.name ?? place.proposedCategoryName!,
              isNew: !category,
              definition: category ? null : place.proposedCategoryDescription,
              reason: place.reason,
            }
          : null,
    };
  });
  list.sort((a, b) => b.papers.length - a.papers.length || a.label.localeCompare(b.label));

  return {
    study: facet.study.title,
    facet: { id: facet.id, name: facet.name, description: facet.description },
    codes: list,
    categories: facet.categories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      papers: categoryPapers.get(c.id)?.size ?? 0,
      codes: list.filter((code) => code.categoryId === c.id).length,
    })),
    papers: results.length,
    saturation: newConceptsPerStep(
      results
        .map((r) => r.analysis.source)
        .sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime() || a.id.localeCompare(b.id))
        .map((s) => s.id),
      list,
    ),
    history,
    canUndo: history.some((h) => !h.undoneAt && h.action !== "suggest"),
  };
}
export type CodingState = Awaited<ReturnType<typeof codingState>>;
export type CodingCode = CodingState["codes"][number];

/**
 * How many concepts each next ten papers brought that no earlier paper had, without the
 * discarded ones. When hardly any come, the scheme is saturated.
 */
export function newConceptsPerStep(
  paperIds: string[],
  codes: { papers: { id: string }[]; state: string }[],
): { papers: number; fresh: number }[] {
  const position = new Map(paperIds.map((id, i) => [id, i]));
  const steps = Array.from({ length: Math.ceil(paperIds.length / PAPERS_PER_STEP) }, (_, i) => ({
    papers: Math.min(paperIds.length, (i + 1) * PAPERS_PER_STEP),
    fresh: 0,
  }));
  for (const code of codes) {
    if (code.state === "discarded") continue;
    const seen = code.papers.flatMap((p) => position.get(p.id) ?? []);
    if (seen.length > 0) steps[Math.floor(Math.min(...seen) / PAPERS_PER_STEP)].fresh++;
  }
  return steps;
}

const reason = z.string().max(1000).nullable().optional();
const keys = z.array(z.string().min(1)).min(1).max(5000);
const named = {
  name: z.string().trim().min(1, "The category needs a name").max(200),
  description: z.string().trim().max(4000).nullable().optional(),
};
export const codingStepSchema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("create"), ...named, codes: keys.optional(), reason }),
  z.object({ step: z.literal("edit"), id: z.string(), ...named, reason }),
  z.object({ step: z.literal("merge"), from: z.string(), into: z.string(), reason }),
  z.object({ step: z.literal("remove"), id: z.string(), reason }),
  z.object({ step: z.literal("order"), ids: z.array(z.string()) }),
  z.object({ step: z.literal("place"), codes: keys, categoryId: z.string(), reason }),
  z.object({ step: z.literal("open"), codes: keys, reason }),
  z.object({ step: z.literal("discard"), codes: keys, reason }),
  z.object({ step: z.literal("accept"), codes: keys }),
  z.object({ step: z.literal("dismiss"), codes: keys }),
  z.object({ step: z.literal("undo") }),
]);
export type CodingStep = z.infer<typeof codingStepSchema>;

interface Snapshot {
  categories: {
    id: string;
    name: string;
    description: string | null;
    standardKey: string | null;
    order: number;
  }[];
  places: {
    keyword: string;
    categoryId: string | null;
    status: "PENDING" | "APPROVED" | "REJECTED";
    source: "LLM" | "USER";
    proposedCategoryName: string | null;
    proposedCategoryDescription: string | null;
    reason: string | null;
  }[];
}

async function snapshot(tx: Tx, facetId: string): Promise<Snapshot> {
  const [categories, places] = await Promise.all([
    tx.facetCategory.findMany({ where: { facetId }, orderBy: { order: "asc" } }),
    tx.facetKeywordMapping.findMany({ where: { facetId } }),
  ]);
  return {
    categories: categories.map(({ id, name, description, standardKey, order }) => ({
      id,
      name,
      description,
      standardKey,
      order,
    })),
    places: places.map((p) => ({
      keyword: p.keyword,
      categoryId: p.categoryId,
      status: p.status,
      source: p.source,
      proposedCategoryName: p.proposedCategoryName,
      proposedCategoryDescription: p.proposedCategoryDescription,
      reason: p.reason,
    })),
  };
}

const quoted = (codes: string[]) =>
  codes.length <= 4
    ? codes.map((c) => `"${c}"`).join(", ")
    : `${codes
        .slice(0, 3)
        .map((c) => `"${c}"`)
        .join(", ")} and ${codes.length - 3} more`;

/** Does one step of the coding and works out again where the papers stand. */
export async function codingStep(
  studyId: string,
  facetId: string,
  step: CodingStep,
  by: string | null,
): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      // One person at a time: a second step waits for the first, then sees its result
      await tx.$queryRaw`SELECT id FROM "Facet" WHERE id = ${facetId} FOR UPDATE`;
      const facet = await openFacet(tx, studyId, facetId);
      const before = await snapshot(tx, facetId);
      const note = (summary: string) =>
        noteChange(tx, {
          studyId,
          facetId,
          facetName: facet.name,
          action: step.step,
          summary,
          reason: "reason" in step ? step.reason : null,
          before,
          by,
        });

      if (step.step === "undo") {
        await undo(tx, studyId, facetId);
      } else {
        await note(await take(tx, facetId, facet.categories, step));
      }

      const categories = await tx.facetCategory.count({ where: { facetId } });
      const type = categories > 0 ? "OPEN_CODED" : "OPEN";
      if (type !== facet.type) {
        await tx.facet.update({
          where: { id: facetId },
          data: {
            type,
            codingEnabled: type === "OPEN_CODED",
            ...(type === "OPEN_CODED" && !facet.codingCreatedAt
              ? { codingCreatedAt: new Date() }
              : {}),
          },
        });
      }
      await rebuildAssignments(tx, { id: facetId, type });
    },
    { timeout: 60_000 },
  );
}

type Step<K extends CodingStep["step"]> = Extract<CodingStep, { step: K }>;

/** The step itself; answers what was done, in words. */
async function take(
  tx: Tx,
  facetId: string,
  categories: { id: string; name: string; description: string | null; order: number }[],
  step: Exclude<CodingStep, Step<"undo">>,
): Promise<string> {
  const category = (id: string) => {
    const found = categories.find((c) => c.id === id);
    if (!found) throw new ClassificationError("This category does not exist any more.", 409);
    return found;
  };
  const free = (name: string, except?: string) => {
    const same = categories.find(
      (c) => c.id !== except && c.name.toLowerCase() === name.toLowerCase(),
    );
    if (same) throw new ClassificationError(`There is a category "${same.name}" already.`, 409);
  };
  const create = (name: string, description?: string | null) =>
    tx.facetCategory.create({
      data: {
        facetId,
        name,
        description: description || null,
        order: Math.max(-1, ...categories.map((c) => c.order)) + 1,
      },
    });

  switch (step.step) {
    case "create": {
      free(step.name);
      const created = await create(step.name, step.description);
      if (!step.codes) return `New category "${step.name}"`;
      const labels = await place(tx, facetId, step.codes, created.id);
      return `New category "${step.name}" with ${quoted(labels)}`;
    }
    case "edit": {
      const old = category(step.id);
      free(step.name, step.id);
      await tx.facetCategory.update({
        where: { id: step.id },
        data: { name: step.name, description: step.description || null },
      });
      return old.name !== step.name
        ? `Category "${old.name}" is now called "${step.name}"`
        : `New definition of "${step.name}"`;
    }
    case "merge": {
      const [from, into] = [category(step.from), category(step.into)];
      if (from.id === into.id) throw new ClassificationError("Choose two different categories.");
      await tx.facetKeywordMapping.updateMany({
        where: { facetId, categoryId: from.id },
        data: { categoryId: into.id },
      });
      await tx.facetCategory.delete({ where: { id: from.id } });
      return `"${from.name}" merged into "${into.name}"`;
    }
    case "remove": {
      const old = category(step.id);
      const { count } = await tx.facetKeywordMapping.deleteMany({
        where: { facetId, categoryId: old.id },
      });
      await tx.facetCategory.delete({ where: { id: old.id } });
      const left = count === 1 ? "its concept is" : `its ${count} concepts are`;
      return `Category "${old.name}" removed${count > 0 ? `; ${left} open again` : ""}`;
    }
    case "order": {
      for (const [order, id] of step.ids.entries()) {
        await tx.facetCategory.updateMany({ where: { id, facetId }, data: { order } });
      }
      return "Categories in another order";
    }
    case "place": {
      const into = category(step.categoryId);
      const labels = await place(tx, facetId, step.codes, into.id);
      return `${quoted(labels)} placed in "${into.name}"`;
    }
    case "open": {
      const labels = await known(tx, facetId, step.codes);
      await tx.facetKeywordMapping.deleteMany({
        where: { facetId, keyword: { in: await stored(tx, facetId, step.codes) } },
      });
      return `${quoted(labels)} taken out of their category`;
    }
    case "discard": {
      const labels = await place(tx, facetId, step.codes, null, "REJECTED");
      return `${quoted(labels)} discarded`;
    }
    case "accept": {
      const wanted = new Set(step.codes);
      const pending = (
        await tx.facetKeywordMapping.findMany({ where: { facetId, status: "PENDING" } })
      ).filter((m) => wanted.has(codeKey(m.keyword)));
      if (pending.length === 0) {
        throw new ClassificationError("There is no suggestion for these concepts any more.", 409);
      }
      const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
      const made: string[] = [];
      let order = Math.max(-1, ...categories.map((c) => c.order));
      for (const m of pending) {
        let categoryId = m.categoryId;
        const name = m.proposedCategoryName;
        if (!categoryId && name) {
          categoryId = byName.get(name.toLowerCase()) ?? null;
          if (!categoryId) {
            categoryId = (
              await tx.facetCategory.create({
                data: {
                  facetId,
                  name,
                  description: m.proposedCategoryDescription,
                  order: ++order,
                },
              })
            ).id;
            byName.set(name.toLowerCase(), categoryId);
            made.push(name);
          }
        }
        if (!categoryId) continue;
        await tx.facetKeywordMapping.update({
          where: { id: m.id },
          data: { categoryId, status: "APPROVED", source: "USER" },
        });
      }
      const n = pending.length;
      return (
        `${n} suggested ${n === 1 ? "place" : "places"} accepted` +
        (made.length > 0
          ? `, with the new ${made.length === 1 ? "category" : "categories"} ${quoted(made)}`
          : "")
      );
    }
    case "dismiss": {
      const wanted = new Set(step.codes);
      const pending = (
        await tx.facetKeywordMapping.findMany({ where: { facetId, status: "PENDING" } })
      ).filter((m) => wanted.has(codeKey(m.keyword)));
      await tx.facetKeywordMapping.deleteMany({ where: { id: { in: pending.map((m) => m.id) } } });
      return `${pending.length} suggestions dismissed`;
    }
  }
}

/** The stored spellings of codes: places from earlier versions kept the papers' spelling. */
async function stored(tx: Tx, facetId: string, codes: string[]): Promise<string[]> {
  const wanted = new Set(codes);
  const all = await tx.facetKeywordMapping.findMany({
    where: { facetId },
    select: { keyword: true },
  });
  return all.map((m) => m.keyword).filter((k) => wanted.has(codeKey(k)));
}

/** How the papers write these codes; refuses codes that no paper has. */
async function known(tx: Tx, facetId: string, codes: string[]): Promise<string[]> {
  const spellings = new Map<string, string[]>();
  const concepts = await tx.facetKeyword.findMany({
    where: { facetId },
    select: { keyword: true },
  });
  for (const { keyword } of concepts) {
    const key = codeKey(keyword);
    spellings.set(key, [...(spellings.get(key) ?? []), keyword]);
  }
  return codes.map((code) => {
    const found = spellings.get(code);
    if (!found)
      throw new ClassificationError("One of these concepts is gone. Reload the page.", 409);
    return commonSpelling(found);
  });
}

async function place(
  tx: Tx,
  facetId: string,
  codes: string[],
  categoryId: string | null,
  status: "APPROVED" | "REJECTED" = "APPROVED",
): Promise<string[]> {
  const labels = await known(tx, facetId, codes);
  await tx.facetKeywordMapping.deleteMany({
    where: { facetId, keyword: { in: await stored(tx, facetId, codes) } },
  });
  await tx.facetKeywordMapping.createMany({
    data: [...new Set(codes)].map((keyword) => ({
      facetId,
      keyword,
      categoryId,
      status,
      source: "USER" as const,
    })),
  });
  return labels;
}

/** Takes back the last step that is not undone yet, by restoring the coding before it. */
async function undo(tx: Tx, studyId: string, facetId: string) {
  const last = await tx.schemeChange.findFirst({
    where: { studyId, facetId, undoneAt: null, action: { not: "suggest" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const before = last?.before as Snapshot | null | undefined;
  if (!last || !before) throw new ClassificationError("There is nothing to undo.", 409);
  await tx.facetKeywordMapping.deleteMany({ where: { facetId } });
  const now = await tx.facetCategory.findMany({ where: { facetId }, select: { id: true } });
  const wanted = new Set(before.categories.map((c) => c.id));
  await tx.facetCategory.deleteMany({ where: { facetId, id: { notIn: [...wanted] } } });
  const there = new Set(now.map((c) => c.id));
  // No name is taken while the old ones come back
  for (const c of now) {
    if (wanted.has(c.id)) {
      await tx.facetCategory.update({ where: { id: c.id }, data: { name: `\u2060${c.id}` } });
    }
  }
  for (const { id, ...data } of before.categories) {
    if (there.has(id)) await tx.facetCategory.update({ where: { id }, data });
    else await tx.facetCategory.create({ data: { id, facetId, ...data } });
  }
  await tx.facetKeywordMapping.createMany({
    data: before.places.map((p) => ({ ...p, facetId })),
  });
  await tx.schemeChange.update({ where: { id: last.id }, data: { undoneAt: new Date() } });
}

/** Asks a model where the open concepts could go. Its answers wait for a person. */
export async function suggestPlaces(studyId: string, facetId: string, by: string | null) {
  const state = await codingState(studyId, facetId);
  const open = state.codes.filter((c) => c.state === "open");
  if (open.length === 0) throw new ClassificationError("Every concept has its place.", 409);
  const facet = await openFacet(prisma, studyId, facetId);
  const reply = await askPythonService<{
    suggestions: {
      key: string;
      categoryId: string | null;
      newCategory: string | null;
      reason: string;
    }[];
    newCategories: { name: string; description: string }[];
    model: string | null;
  }>(
    "/api/coding/suggest",
    {
      facet: { name: facet.name, description: facet.description },
      research_questions: facet.study.researchQuestions.map((q) => q.question),
      categories: facet.categories.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
      })),
      codes: open.map((c) => ({
        key: c.key,
        label: c.label,
        papers: c.papers.length,
        quote: c.papers.find((p) => p.quote)?.quote?.slice(0, 300) ?? null,
      })),
      // A scheme with many categories needs few more, a new one a handful
      max_new: Math.max(3, 12 - facet.categories.length),
    },
    null,
  );
  const definitions = new Map(reply.newCategories.map((c) => [c.name, c.description]));
  const useful = reply.suggestions.filter((s) => s.categoryId || s.newCategory);
  await prisma.$transaction(async (tx) => {
    const alive = new Set(
      (await tx.facetCategory.findMany({ where: { facetId }, select: { id: true } })).map(
        (c) => c.id,
      ),
    );
    // A person may have placed some of them in the meantime
    const settled = new Set(
      (
        await tx.facetKeywordMapping.findMany({
          where: { facetId, status: { not: "PENDING" } },
          select: { keyword: true },
        })
      ).map((m) => codeKey(m.keyword)),
    );
    await tx.facetKeywordMapping.deleteMany({ where: { facetId, status: "PENDING" } });
    await tx.facetKeywordMapping.createMany({
      data: useful
        .filter((s) => !settled.has(s.key) && (!s.categoryId || alive.has(s.categoryId)))
        .map((s) => ({
          facetId,
          keyword: s.key,
          categoryId: s.categoryId,
          status: "PENDING" as const,
          source: "LLM" as const,
          proposedCategoryName: s.categoryId ? null : s.newCategory,
          proposedCategoryDescription: s.newCategory
            ? (definitions.get(s.newCategory) ?? null)
            : null,
          reason: s.reason || null,
        })),
      skipDuplicates: true,
    });
    await noteChange(tx, {
      studyId,
      facetId,
      facetName: facet.name,
      action: "suggest",
      summary:
        `${reply.model ?? "A model"} suggested places for ${useful.length} of ${open.length} concepts` +
        (reply.newCategories.length > 0
          ? `, ${reply.newCategories.length} new ${reply.newCategories.length === 1 ? "category" : "categories"} among them`
          : ""),
      by,
    });
  });
}
