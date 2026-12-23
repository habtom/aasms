/**
 * Why the stored file of a paper holds no text that could be read, as it is kept with the
 * paper's text (`SourceText.problem`): "scan", or a sentence for a person (a locked or
 * damaged PDF, a missing file, an empty page). Without the database, also for the browser.
 */

/** The reason in words. */
export const problemInWords = (problem: string) =>
  problem === "scan"
    ? "The PDF is a scan: its pages are pictures, and the tool reads only text."
    : problem;

/** What follows for the full-text screening. */
export const NO_MODEL_ASKED =
  "No model is asked about a file without text: the paper waits for a copy with text, or for your decision.";

/** The same of the papers of a run. */
export const notAsked = (papers: number) =>
  papers === 1
    ? "1 paper was not screened: its stored file holds no text. It waits for a copy with text, or for a person."
    : `${papers} papers were not screened: their stored files hold no text. They wait for copies with text, or for a person.`;
