import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { MARK_END, MARK_START, PASSAGES_PER_PAPER, type FoundPaper, type Passage } from "./found";
import { inWords, type Clause } from "./query";

/**
 * The search in the texts of a study. The database keeps the words of every page and of
 * every record ("search" columns, see the migration), so that nothing is read again here.
 * A paper is found when each condition holds somewhere in it: on any page of its text, or
 * in its record (title, abstract, venue, authors, keywords).
 */

/** A query as the database reads it. */
export interface AskedQuery {
  /** One condition after the other, each as a tsquery that the database wrote itself */
  clauses: { not: boolean; query: string }[];
  /** Everything that may be found, for counting pages and marking passages; null when the query only excludes */
  any: string | null;
  /** What was typed and is not searched: words too common to be kept, signs */
  ignored: string[];
}

interface AskedTerm {
  n: number;
  query: string;
  nodes: number;
}

const either = (queries: string[]) => queries.map((query) => `(${query})`).join(" | ");

/** Has the database read each term: its word stems, and whether anything is left of it. */
export async function askQuery(clauses: Clause[]): Promise<AskedQuery> {
  const terms = clauses.flatMap((clause) => clause.any);
  if (terms.length === 0) return { clauses: [], any: null, ignored: [] };
  const kinds = terms.map((term) => term.kind);
  const asked = terms.map((term) => term.asked);
  const read = await prisma.$queryRaw<AskedTerm[]>`
    SELECT n::int AS n, q::text AS query, numnode(q)::int AS nodes
    FROM (
      SELECT n,
             CASE WHEN kind = 'prefix' THEN to_tsquery('english', asked || ':*')
                  ELSE phraseto_tsquery('english', asked) END AS q
      FROM unnest(${kinds}::text[], ${asked}::text[]) WITH ORDINALITY AS term(kind, asked, n)
    ) terms
    ORDER BY n`;

  const result: AskedQuery = { clauses: [], any: null, ignored: [] };
  let at = 0;
  for (const clause of clauses) {
    const queries: string[] = [];
    for (const term of clause.any) {
      const said = read[at++];
      if (said && said.nodes > 0) queries.push(said.query);
      else result.ignored.push(inWords(term));
    }
    if (queries.length > 0) result.clauses.push({ not: clause.not, query: either(queries) });
  }
  const positive = result.clauses.filter((clause) => !clause.not).map((clause) => clause.query);
  result.any = positive.length > 0 ? either(positive) : null;
  return result;
}

// The words of a record: those the database keeps, and the short lists it cannot keep
const RECORD_WORDS = Prisma.sql`coalesce(s."search", ''::tsvector) || to_tsvector('english',
  concat_ws(' ', array_to_string(s."authors", ' '), array_to_string(s."keywords", ' ')))`;

/** The papers of a study that meet every condition of the query. */
export async function searchStudy(studyId: string, asked: AskedQuery): Promise<FoundPaper[]> {
  const { clauses, any } = asked;
  if (clauses.length === 0) return [];
  // Each condition is told per paper: whether any page of its text meets it
  const flag = (index: number) => Prisma.raw(`c${index}`);
  const flags = clauses.map(
    (clause, index) =>
      Prisma.sql`bool_or(p."search" @@ ${clause.query}::tsquery) AS ${flag(index)}`,
  );
  const conditions = clauses.map((clause, index) => {
    const holds = Prisma.sql`(coalesce(h.${flag(index)}, false) OR r.words @@ ${clause.query}::tsquery)`;
    return clause.not ? Prisma.sql`NOT ${holds}` : holds;
  });
  const pages = any
    ? Prisma.sql`count(*) FILTER (WHERE p."search" @@ ${any}::tsquery)::int`
    : Prisma.sql`0`;
  const inRecord = any ? Prisma.sql`r.words @@ ${any}::tsquery` : Prisma.sql`false`;
  const all = either(clauses.map((clause) => clause.query));
  return prisma.$queryRaw<FoundPaper[]>`
    WITH hits AS MATERIALIZED (
      SELECT t."sourceId" AS id, ${pages} AS pages, ${Prisma.join(flags, ", ")}
      FROM "SourceTextPage" p
      JOIN "SourceText" t ON t."id" = p."textId"
      JOIN "Source" o ON o."id" = t."sourceId"
      WHERE o."studyId" = ${studyId} AND p."search" @@ ${all}::tsquery
      GROUP BY t."sourceId"
    ), record AS MATERIALIZED (
      SELECT s."id", ${RECORD_WORDS} AS words,
             CASE k."kind" WHEN 'PDF' THEN 'pdf' WHEN 'PAGE' THEN 'page' END AS "text"
      FROM "Source" s
      LEFT JOIN "SourceText" k ON k."sourceId" = s."id" AND k."problem" IS NULL
      WHERE s."studyId" = ${studyId}
    )
    SELECT r."id", r."text", coalesce(h.pages, 0)::int AS pages, ${inRecord} AS "inRecord"
    FROM record r
    LEFT JOIN hits h ON h.id = r."id"
    WHERE ${Prisma.join(conditions, " AND ")}`;
}

const HEADLINE = `StartSel=${MARK_START}, StopSel=${MARK_END}, MaxFragments=2, MaxWords=26, MinWords=10, FragmentDelimiter=" … "`;

interface PassageRow {
  id: string;
  kind: string | null;
  page: number | null;
  passage: string;
}

/**
 * For some papers of a study: the pieces of their texts in which the words stand, and of
 * their abstracts. Papers that hold none of the words are not in the answer.
 */
export async function passagesOf(
  studyId: string,
  ids: string[],
  any: string,
): Promise<Record<string, Passage[]>> {
  if (ids.length === 0) return {};
  const [texts, abstracts] = await Promise.all([
    prisma.$queryRaw<PassageRow[]>`
      WITH best AS (
        SELECT t."sourceId" AS id, t."kind", p."page", p."text" AS body,
               row_number() OVER (
                 PARTITION BY t."sourceId"
                 ORDER BY ts_rank(p."search", ${any}::tsquery) DESC, p."page", p."id"
               ) AS place
        FROM "SourceTextPage" p
        JOIN "SourceText" t ON t."id" = p."textId"
        JOIN "Source" s ON s."id" = t."sourceId"
        WHERE s."studyId" = ${studyId} AND s."id" = ANY(${ids}::text[])
          AND p."search" @@ ${any}::tsquery
      )
      SELECT id, kind, page, ts_headline('english', body, ${any}::tsquery, ${HEADLINE}) AS passage
      FROM best
      WHERE place <= ${PASSAGES_PER_PAPER}
      ORDER BY id, page`,
    prisma.$queryRaw<PassageRow[]>`
      SELECT s."id", NULL::text AS kind, NULL::int AS page,
             ts_headline('english', s."abstract", ${any}::tsquery, ${HEADLINE}) AS passage
      FROM "Source" s
      WHERE s."studyId" = ${studyId} AND s."id" = ANY(${ids}::text[])
        AND s."abstract" IS NOT NULL
        AND to_tsvector('english', s."abstract") @@ ${any}::tsquery`,
  ]);

  const found: Record<string, Passage[]> = {};
  const add = (row: PassageRow, from: Passage["from"]) =>
    (found[row.id] ??= []).push({ from, page: row.page, text: row.passage });
  for (const row of texts) add(row, row.kind === "PDF" ? "pdf" : "page");
  // The abstract comes last: the text of the paper says more about where a word stands
  for (const row of abstracts) add(row, "abstract");
  return found;
}
