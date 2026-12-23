import {
  inPieces,
  placeOf,
  whereFound,
  type FoundPaper,
  type Passage,
} from "@/lib/services/texts/found";

/**
 * Under the title of a paper that the search in the texts found: the pieces of its pages
 * in which the words stand, each with its page, and in how many places they stand in all.
 */
export function FoundIn({ paper, passages }: { paper: FoundPaper; passages?: Passage[] }) {
  const where = whereFound(paper);
  if (!where && !passages?.length) return null;
  return (
    <div
      data-testid="found-in"
      className="mt-1 space-y-0.5 whitespace-normal text-xs text-muted-foreground"
    >
      {passages?.map((passage, index) => (
        <p key={index} className="line-clamp-2">
          <span className="mr-1.5 font-medium text-foreground/70">{placeOf(passage)}</span>
          {"\u2026 "}
          {inPieces(passage.text).map((piece, at) =>
            piece.found ? (
              <mark
                key={at}
                className="rounded-sm bg-yellow-200 px-0.5 text-foreground dark:bg-yellow-900/70"
              >
                {piece.text}
              </mark>
            ) : (
              piece.text
            ),
          )}
          {" \u2026"}
        </p>
      ))}
      {where && <p>{where}</p>}
    </div>
  );
}
