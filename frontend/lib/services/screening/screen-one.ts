import type { Source } from "@prisma/client";
import { saveScreeningResult, type ScreeningResult } from "@/lib/api-utils/screening-persistence";
import { askPythonService } from "@/lib/api-utils/source-preparation";
import { publicationYear } from "@/lib/publication-year";
import type { ScreeningOutcome } from "@/lib/screening-outcome";
import { criteriaOf } from "./full-text";
import { countRunOutcome, currentSetup, finishRunRecord, startRunRecord } from "./run-record";
import { addUsage } from "./usage";

/** Screens the title and abstract of one paper, as the screening after an import does. */
export async function screenTitleAndAbstract(
  source: Source,
  startedBy: string | null = null,
): Promise<ScreeningOutcome> {
  const criteria = await criteriaOf(source.studyId);
  const setup = await currentSetup();
  const result = await askPythonService<ScreeningResult>(
    "/api/import/check-relevance",
    {
      source: {
        title: source.title,
        authors: source.authors,
        year: publicationYear(source.publicationDate),
        venue: source.venue,
        doi: source.doi,
        abstract: source.abstract,
        url: source.originalUrl,
        bibtex: source.bibtex,
      },
      research_questions: criteria.researchQuestions,
      inclusion_criteria: criteria.inclusionCriteria,
      exclusion_criteria: criteria.exclusionCriteria,
    },
    null,
  );
  const record = await startRunRecord({
    studyId: source.studyId,
    stage: "SCREENING",
    trigger: "single",
    paperCount: 1,
    importBatchId: source.importBatchId,
    criteria,
    setup,
    startedBy,
  });
  const links = (source.metadataExtension as { pdf_link?: string } | null) ?? {};
  const outcome = await saveScreeningResult(source, result, record.id, {
    hasPdfLink: Boolean(links.pdf_link),
  });
  await countRunOutcome(record.id, outcome, addUsage([], result.usage));
  await finishRunRecord(record.id, 1, 1);
  return outcome;
}
