/**
 * What a person typed into the search of the texts, taken apart. A word is found in all
 * its forms (plan, plans, planning); words in quotation marks are found next to each other
 * in that order; OR joins alternatives; a minus leaves out the papers that have a word; a
 * star stands for every ending. Nothing here asks the database: it runs in the browser too.
 */

export interface Term {
  kind: "word" | "phrase" | "prefix";
  /** As it was typed, for messages */
  typed: string;
  /** What the database is asked for */
  asked: string;
}

export interface Clause {
  /** A paper has to hold one of these ... */
  any: Term[];
  /** ... or, with `not`, none of them */
  not: boolean;
}

/** An error whose words are meant for the person. */
export class QueryError extends Error {
  readonly status = 400;
}

export const MAX_QUERY_CHARS = 500;
export const MAX_TERMS = 24;

const QUOTES = '"\u201c\u201d\u201e\u201f\u00ab\u00bb';
const MINUS = "-\u2212\u2013";
const SPACE = /\s/;

/**
 * A hyphen between two letters becomes a space: the database reads "long-horizon" as the
 * words long and horizon next to each other, which also finds "long horizon". A hyphen
 * before a digit stays ("GPT-4"), since the texts are read that way too.
 */
function asAsked(typed: string): string {
  return typed
    .replace(/(?<=\p{L})[-\u2010-\u2013](?=\p{L})/gu, " ")
    .replace(/\*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type Item = { term: Term; not: boolean } | "OR";

function items(text: string): Item[] {
  const found: Item[] = [];
  let at = 0;
  while (at < text.length) {
    if (SPACE.test(text[at])) {
      at++;
      continue;
    }
    // A minus counts only directly before what it excludes
    const next = text[at + 1];
    const not = MINUS.includes(text[at]) && next !== undefined && !SPACE.test(next);
    if (not) at++;

    if (QUOTES.includes(text[at])) {
      let end = at + 1;
      while (end < text.length && !QUOTES.includes(text[end])) end++;
      const typed = text.slice(at + 1, end).trim();
      at = end + 1;
      const asked = asAsked(typed);
      if (asked) found.push({ term: { kind: "phrase", typed, asked }, not });
      continue;
    }

    let end = at;
    while (end < text.length && !SPACE.test(text[end]) && !QUOTES.includes(text[end])) end++;
    // Brackets are not read; without them "(planning OR scheduling)" still says what it means
    const typed = text
      .slice(at, end)
      .replace(/^[([{]+/, "")
      .replace(/[)\]},;]+$/, "");
    at = end;
    if (!typed || typed === "AND") continue;
    if (typed === "OR" && !not) {
      found.push("OR");
      continue;
    }
    if (/^[\p{L}\p{N}]{2,}\*$/u.test(typed)) {
      const asked = typed.slice(0, -1).toLowerCase();
      found.push({ term: { kind: "prefix", typed, asked }, not });
      continue;
    }
    const asked = asAsked(typed);
    // A stray sign between words ("-", "&") is nothing that was meant to be searched
    if (/[\p{L}\p{N}]/u.test(asked)) found.push({ term: { kind: "word", typed, asked }, not });
  }
  return found;
}

/** The query as a list of conditions that a paper has to meet, all of them. */
export function parseQuery(input: string): Clause[] {
  const text = input.normalize("NFKC").trim();
  if (text.length > MAX_QUERY_CHARS) {
    throw new QueryError(`The search is longer than ${MAX_QUERY_CHARS} characters.`);
  }
  const clauses: Clause[] = [];
  let joins = false;
  for (const item of items(text)) {
    const last = clauses[clauses.length - 1];
    if (item === "OR") {
      // An OR after something that is excluded, or at the beginning, joins nothing
      joins = Boolean(last) && !last.not;
      continue;
    }
    if (joins && !item.not) last.any.push(item.term);
    else clauses.push({ any: [item.term], not: item.not });
    joins = false;
  }
  const terms = clauses.reduce((sum, clause) => sum + clause.any.length, 0);
  if (terms > MAX_TERMS) {
    throw new QueryError(`The search has more than ${MAX_TERMS} words and phrases.`);
  }
  return clauses;
}

/** A term as a person would type it again. */
export const inWords = (term: Term) => (term.kind === "phrase" ? `"${term.typed}"` : term.typed);
