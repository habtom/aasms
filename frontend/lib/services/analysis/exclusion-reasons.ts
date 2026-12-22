/**
 * Why the excluded papers of a study were excluded, for the PRISMA diagram.
 *
 * Each excluded paper counts once, under the first criterion that excluded it in the
 * order I1, I2, ..., E1, E2, ... (an inclusion criterion found not met, or an exclusion
 * criterion found met; undecided criteria exclude nothing). A paper a person excluded
 * naming a criterion counts under that criterion. Papers a person excluded without
 * naming one, where the stored analysis rules nothing out, count as "Excluded by a
 * person", and papers without any analysis as "No reason recorded". The other reasons
 * come from each paper's stored analysis: the full-text one where it ran, else the
 * screening's.
 */
import { prisma } from "@/lib/db";
import { criterionName } from "@/lib/plain-verdict";
import type { ExclusionReason } from "@/types/analysis";

export type { ExclusionReason };

/** One excluding criterion of one excluded paper, or the paper alone when none. */
export interface ExclusionReasonRow {
  sourceId: string;
  kind: "I" | "E" | null;
  /** Position of the criterion in the stored analysis, from 1 */
  ord: number | null;
  text: string | null;
  /** The status a person last set on the paper, if any */
  personStatus: string | null;
  /** The criterion the person named for it, e.g. "I2" */
  personReason?: string | null;
}

export interface StudyCriteria {
  inclusion: string[];
  exclusion: string[];
}

const PERSON = "Excluded by a person";
const NONE = "No reason recorded";

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

/** Group the rows of the excluded papers into reasons, in criteria order. */
export function groupExclusionReasons(
  rows: ExclusionReasonRow[],
  criteria: StudyCriteria,
): { excluded: number; reasons: ExclusionReason[] } {
  const bySource = new Map<string, ExclusionReasonRow[]>();
  for (const row of rows) {
    const list = bySource.get(row.sourceId) ?? [];
    list.push(row);
    bySource.set(row.sourceId, list);
  }

  const current = {
    I: criteria.inclusion.map(clean),
    E: criteria.exclusion.map(clean),
  };
  const reasons = new Map<string, ExclusionReason>();
  // Where each reason sorts: current criteria in their order, earlier wordings after
  const rank = new Map<ExclusionReason, number>();
  const reasonFor = (row: ExclusionReasonRow) => {
    const kind = row.kind!;
    const text = clean(row.text ?? "");
    const index = current[kind].indexOf(text);
    const position = index >= 0 ? index : (row.ord ?? 1) - 1;
    const key = `${kind}:${text}`;
    let reason = reasons.get(key);
    if (!reason) {
      const name = criterionName(text, kind, position, Infinity);
      reason = {
        key: index >= 0 ? name.label : key,
        ...name,
        papers: 0,
        excludedBy: 0,
        ...(index < 0 ? { earlierWording: true } : {}),
      };
      reasons.set(key, reason);
      rank.set(reason, (kind === "I" ? 0 : 1_000_000) + (index >= 0 ? 0 : 1000) + position);
    }
    return reason;
  };
  const byRank = (a: ExclusionReason, b: ExclusionReason) => rank.get(a)! - rank.get(b)!;

  // The current criteria by their short name, for the reasons people give
  const byLabel = new Map<string, ExclusionReasonRow>();
  for (const kind of ["I", "E"] as const) {
    (kind === "I" ? criteria.inclusion : criteria.exclusion).forEach((text, i) => {
      const row = { sourceId: "", kind, ord: i + 1, text, personStatus: null };
      byLabel.set(criterionName(text, kind, i).label, row);
    });
  }

  let person = 0;
  let none = 0;
  for (const list of bySource.values()) {
    const named =
      list[0].personStatus === "EXCLUDED" ? byLabel.get(list[0].personReason ?? "") : undefined;
    if (named) {
      const reason = reasonFor(named);
      reason.papers++;
      reason.excludedBy++;
      continue;
    }
    const excluding = [
      ...new Set(
        list.filter((row) => row.kind === "I" || row.kind === "E").map((row) => reasonFor(row)),
      ),
    ].sort(byRank);
    if (excluding.length === 0) {
      if (list[0].personStatus === "EXCLUDED") person++;
      else none++;
      continue;
    }
    excluding[0].papers++;
    for (const reason of excluding) reason.excludedBy++;
  }

  const sorted = [...reasons.values()].sort(byRank);
  if (person > 0) {
    sorted.push({ key: "person", label: "", text: PERSON, papers: person, excludedBy: person });
  }
  if (none > 0) {
    sorted.push({ key: "none", label: "", text: NONE, papers: none, excludedBy: none });
  }
  return { excluded: bySource.size, reasons: sorted };
}

/**
 * The excluding criteria of every excluded paper of a study. Reads only the few
 * fields it needs from the stored criteria, which also hold every vote's reasoning.
 */
export async function exclusionReasonRows(studyId: string): Promise<ExclusionReasonRow[]> {
  return prisma.$queryRaw<ExclusionReasonRow[]>`
    SELECT s.id AS "sourceId",
           x.kind AS kind,
           x.ord::int AS ord,
           x.text AS text,
           (SELECT p."toStatus"::text FROM "PersonDecision" p
             WHERE p."sourceId" = s.id ORDER BY p."createdAt" DESC LIMIT 1) AS "personStatus",
           (SELECT p.reason FROM "PersonDecision" p
             WHERE p."sourceId" = s.id ORDER BY p."createdAt" DESC LIMIT 1) AS "personReason"
    FROM "Source" s
    LEFT JOIN "SourceAnalysis" a ON a."sourceId" = s.id
    LEFT JOIN LATERAL (
      SELECT 'I' AS kind, e.ord, e.c->>'criterion' AS text
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(a."inclusionCriteria") = 'array'
             THEN a."inclusionCriteria" ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS e(c, ord)
      WHERE COALESCE(e.c->'undecided', 'false'::jsonb) <> 'true'::jsonb
        AND COALESCE(e.c->'decision', e.c->'fulfilled') = 'false'::jsonb
      UNION ALL
      SELECT 'E' AS kind, e.ord, e.c->>'criterion' AS text
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(a."exclusionCriteria") = 'array'
             THEN a."exclusionCriteria" ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS e(c, ord)
      WHERE COALESCE(e.c->'undecided', 'false'::jsonb) <> 'true'::jsonb
        AND COALESCE(e.c->'decision', e.c->'fulfilled') = 'true'::jsonb
    ) x ON true
    WHERE s."studyId" = ${studyId}
      AND (s."finalDecision" = 'EXCLUDE' OR s.status = 'EXCLUDED')
  `;
}

/**
 * The exclusion reasons of a study, in criteria order: a function that groups those of
 * the papers named, or of all excluded papers for null. The keys of a reason are the same
 * whichever papers are asked for.
 */
export async function loadExclusionReasons(studyId: string) {
  const [rows, parameters] = await Promise.all([
    exclusionReasonRows(studyId),
    prisma.studyParameters.findUnique({
      where: { studyId },
      select: {
        inclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
        exclusionCriteria: { orderBy: { order: "asc" }, select: { criterion: true } },
      },
    }),
  ]);
  const criteria = {
    inclusion: parameters?.inclusionCriteria.map((c) => c.criterion) ?? [],
    exclusion: parameters?.exclusionCriteria.map((c) => c.criterion) ?? [],
  };
  return (sourceIds: string[] | null) => {
    const wanted = sourceIds && new Set(sourceIds);
    return groupExclusionReasons(
      wanted ? rows.filter((row) => wanted.has(row.sourceId)) : rows,
      criteria,
    );
  };
}
