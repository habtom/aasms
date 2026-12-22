import { CONSENSUS } from "@/lib/agreement";
import { personLabel } from "@/lib/current-user";

/** How files that are published call the people of a study. */
export interface People {
  /** The person behind a stored name or ORCID iD; null where nobody is recorded */
  who: (stored: string | null | undefined) => string | null;
  /** What somebody wrote, with the people named in it called the same way */
  inWords: (text: string | null | undefined) => string | null;
}

// Names nobody: "A", "Reviewer 2"
const NO_NAME = /^(.|(reviewer|rater|coder|author|person) ?\w{1,2})$/i;

/** By their names, or else as Reviewer 1, Reviewer 2 and so on, in the order given. */
export function peopleOf(stored: (string | null)[], named: boolean): People {
  if (named) return { who: personLabel, inWords: (text) => text ?? null };

  const names = [...new Set(stored.flatMap((s) => personLabel(s) ?? []))];
  const kept = names.filter((name) => name === CONSENSUS || NO_NAME.test(name));
  const taken = new Set(kept.map((name) => name.toLowerCase()));
  const called = new Map(kept.map((name) => [name, name]));
  let number = 0;
  for (const name of names) {
    if (called.has(name)) continue;
    do number++;
    while (taken.has(`reviewer ${number}`));
    called.set(name, `Reviewer ${number}`);
  }

  const hidden = names
    .filter((name) => called.get(name) !== name)
    // "Ann Lee" before "Ann"
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const mentioned = new RegExp(`(?<![\\p{L}\\p{N}])(${hidden.join("|")})(?![\\p{L}\\p{N}])`, "gu");
  return {
    who: (id) => {
      const name = personLabel(id);
      return name === null ? null : (called.get(name) ?? "Somebody");
    },
    inWords: (text) =>
      text && hidden.length > 0
        ? text.replace(mentioned, (name) => called.get(name)!)
        : (text ?? null),
  };
}
