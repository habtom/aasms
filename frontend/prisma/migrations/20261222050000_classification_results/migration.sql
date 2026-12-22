-- The classification keeps, for each facet of a paper, what was found and on which words
-- it rests; a facet may take several categories; people classify papers on their own to
-- measure it. The full-text screening keeps its own verdict.
ALTER TYPE "AnalysisStage" ADD VALUE 'CLASSIFICATION';

CREATE TYPE "ClassificationOutcome" AS ENUM ('ASSIGNED', 'NONE_FITS', 'NOT_APPLICABLE', 'UNCLEAR', 'FAILED');

CREATE TYPE "ReadingDepth" AS ENUM ('METADATA', 'ABSTRACT', 'INTRODUCTION', 'FULL_TEXT');

CREATE TYPE "ReviewPurpose" AS ENUM ('SCREENING', 'CLASSIFICATION');

ALTER TABLE "ReviewSet" ADD COLUMN "purpose" "ReviewPurpose" NOT NULL DEFAULT 'SCREENING';

ALTER TABLE "Source" ADD COLUMN "fullTextVerdict" "ScreeningVerdict";

ALTER TABLE "Facet" ADD COLUMN "multiple" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Facet" ADD COLUMN "standardKey" TEXT;

ALTER TABLE "FacetCategory" ADD COLUMN "standardKey" TEXT;

ALTER TABLE "FacetKeyword" ADD COLUMN "quoteFound" BOOLEAN;
ALTER TABLE "FacetKeyword" ADD COLUMN "models" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "FacetKeyword" ADD COLUMN "isManual" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "FacetKeywordMapping" ADD COLUMN "reason" TEXT;

CREATE TABLE "FacetResult" (
    "id" TEXT NOT NULL,
    "analysisId" TEXT NOT NULL,
    "facetId" TEXT NOT NULL,
    "outcome" "ClassificationOutcome" NOT NULL,
    "quote" TEXT,
    "quoteFound" BOOLEAN,
    "reasoning" TEXT,
    "suggestion" TEXT,
    "confidence" DOUBLE PRECISION,
    "basis" "ReadingDepth",
    "review" TEXT,
    "models" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "details" JSONB,
    "facetVersion" TEXT,
    "runId" TEXT,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "checkedBy" TEXT,
    "checkedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacetResult_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ReferenceClassification" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "facetId" TEXT NOT NULL,
    "rater" TEXT NOT NULL,
    "outcome" "ClassificationOutcome" NOT NULL,
    "categoryIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "conditions" JSONB,
    "note" TEXT,
    "seconds" INTEGER,
    "decidedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferenceClassification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SchemeChange" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "facetId" TEXT,
    "facetName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "undoneAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SchemeChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SchemeChange_studyId_idx" ON "SchemeChange"("studyId");
CREATE INDEX "SchemeChange_facetId_idx" ON "SchemeChange"("facetId");

CREATE UNIQUE INDEX "FacetResult_analysisId_facetId_key" ON "FacetResult"("analysisId", "facetId");
CREATE INDEX "FacetResult_facetId_idx" ON "FacetResult"("facetId");
CREATE INDEX "FacetResult_runId_idx" ON "FacetResult"("runId");

CREATE UNIQUE INDEX "ReferenceClassification_sourceId_facetId_rater_key" ON "ReferenceClassification"("sourceId", "facetId", "rater");
CREATE INDEX "ReferenceClassification_studyId_rater_idx" ON "ReferenceClassification"("studyId", "rater");
CREATE INDEX "ReferenceClassification_facetId_idx" ON "ReferenceClassification"("facetId");

ALTER TABLE "FacetResult" ADD CONSTRAINT "FacetResult_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "SourceAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FacetResult" ADD CONSTRAINT "FacetResult_facetId_fkey" FOREIGN KEY ("facetId") REFERENCES "Facet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FacetResult" ADD CONSTRAINT "FacetResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ScreeningRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ReferenceClassification" ADD CONSTRAINT "ReferenceClassification_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferenceClassification" ADD CONSTRAINT "ReferenceClassification_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferenceClassification" ADD CONSTRAINT "ReferenceClassification_facetId_fkey" FOREIGN KEY ("facetId") REFERENCES "Facet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SchemeChange" ADD CONSTRAINT "SchemeChange_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchemeChange" ADD CONSTRAINT "SchemeChange_facetId_fkey" FOREIGN KEY ("facetId") REFERENCES "Facet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Results from before: one per paper and facet, from the rows that hold its categories.
-- What a person set stays theirs.
INSERT INTO "FacetResult" ("id", "analysisId", "facetId", "outcome", "reasoning", "confidence", "isManual", "checkedAt")
SELECT
    gen_random_uuid()::text,
    c."analysisId",
    c."facetId",
    (CASE WHEN bool_or(c."categoryId" IS NOT NULL OR c."value" IS NOT NULL) THEN 'ASSIGNED' ELSE 'UNCLEAR' END)::"ClassificationOutcome",
    max(c."reasoning"),
    avg(c."confidence"),
    bool_or(c."isManualOverride"),
    CASE WHEN bool_or(c."isManualOverride") THEN max(c."createdAt") END
FROM "Classification" c
GROUP BY c."analysisId", c."facetId";
