import { Prisma } from "@prisma/client";

/**
 * The tables of a study, in an order that puts every record after the records it
 * points to, and how to find a study's rows in each. Export and import walk this
 * list; tests check it against the schema, so a new model cannot be left out.
 */

export interface StudyTable {
  /** The Prisma model, e.g. "AnalysisVote" */
  model: Prisma.ModelName;
  /** The filter that finds the rows of one study */
  where: (studyId: string) => Record<string, unknown>;
}

const byStudy = (studyId: string) => ({ studyId });
const byParameters = (studyId: string) => ({ parameters: { studyId } });
const byFacet = (studyId: string) => ({ facet: { studyId } });
const bySource = (studyId: string) => ({ source: { studyId } });
const byAnalysis = (studyId: string) => ({ analysis: { source: { studyId } } });
const byCheck = (studyId: string) => ({ check: { studyId } });
const byRun = (studyId: string) => ({ run: { studyId } });
const bySet = (studyId: string) => ({ set: { studyId } });
const byRound = (studyId: string) => ({ round: { studyId } });

export const STUDY_TABLES: StudyTable[] = [
  { model: "Study", where: (studyId) => ({ id: studyId }) },
  { model: "ResearchQuestion", where: byStudy },
  { model: "StudyParameters", where: byStudy },
  { model: "FormalSource", where: byParameters },
  { model: "GreySource", where: byParameters },
  { model: "InclusionCriterion", where: byParameters },
  { model: "ExclusionCriterion", where: byParameters },
  { model: "Facet", where: byStudy },
  { model: "FacetCategory", where: byFacet },
  { model: "FacetResearchQuestion", where: byFacet },
  { model: "ImportBatch", where: byStudy },
  { model: "SearchProtocolEntry", where: byStudy },
  { model: "AuditDraw", where: byStudy },
  { model: "ScreeningRun", where: byStudy },
  { model: "FixedSetup", where: byStudy },
  { model: "AnalysisConfiguration", where: byStudy },
  { model: "Source", where: byStudy },
  { model: "SourceText", where: bySource },
  { model: "SourceTextPage", where: (studyId) => ({ of: { source: { studyId } } }) },
  { model: "ScreeningRunResult", where: byRun },
  { model: "SourceAnalysis", where: bySource },
  { model: "AnalysisVote", where: byAnalysis },
  { model: "Classification", where: byAnalysis },
  { model: "FacetKeyword", where: byAnalysis },
  { model: "FacetResult", where: byAnalysis },
  { model: "FacetKeywordMapping", where: byFacet },
  { model: "PersonDecision", where: bySource },
  { model: "ReferenceDecision", where: byStudy },
  { model: "ReferenceClassification", where: byStudy },
  { model: "SchemeChange", where: byStudy },
  { model: "ReviewSet", where: byStudy },
  { model: "ReviewSetPaper", where: bySet },
  { model: "KnownPaper", where: byStudy },
  { model: "StabilityCheck", where: byStudy },
  { model: "StabilityPaper", where: byCheck },
  { model: "MethodNote", where: byStudy },
  { model: "SnowballRound", where: byStudy },
  { model: "SnowballSeed", where: byRound },
  { model: "SnowballCandidate", where: byRound },
  { model: "SnowballLink", where: (studyId) => ({ seed: { round: { studyId } } }) },
];

export type DmmfModel = Prisma.DMMF.Model;
export type DmmfField = Prisma.DMMF.Field;

/** The schema's description of a model. */
export function dmmfModel(model: string): DmmfModel {
  const found = Prisma.dmmf.datamodel.models.find((m) => m.name === model);
  if (!found) throw new Error(`Unknown model ${model}`);
  return found;
}

/** The columns of a model: scalar and enum fields, no relations. */
export function columns(model: string): DmmfField[] {
  return dmmfModel(model).fields.filter((f) => f.kind === "scalar" || f.kind === "enum");
}

/** The foreign keys a model holds: each column and the model it points to. */
export function foreignKeys(model: string): { column: string; target: string }[] {
  return dmmfModel(model).fields.flatMap((f) =>
    f.kind === "object" && f.relationFromFields?.length
      ? f.relationFromFields.map((column) => ({ column, target: f.type }))
      : [],
  );
}

/** "AnalysisVote" -> "analysisVote", the name of the model's delegate on the client. */
export function delegateName(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}
