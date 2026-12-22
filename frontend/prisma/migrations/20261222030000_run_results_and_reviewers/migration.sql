-- Each run keeps its own verdict on every paper, so that runs with different criteria can
-- be compared, and votes of earlier runs stay on record.
CREATE TABLE "ScreeningRunResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "verdict" "ScreeningVerdict" NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScreeningRunResult_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ScreeningRunResult_runId_sourceId_key" ON "ScreeningRunResult"("runId", "sourceId");
CREATE INDEX "ScreeningRunResult_sourceId_idx" ON "ScreeningRunResult"("sourceId");
ALTER TABLE "ScreeningRunResult" ADD CONSTRAINT "ScreeningRunResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ScreeningRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ScreeningRunResult" ADD CONSTRAINT "ScreeningRunResult_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AnalysisVote" ADD COLUMN "superseded" BOOLEAN NOT NULL DEFAULT false;

-- People may answer "uncertain", give a reason, and decide in the app
CREATE TYPE "ReviewDecision" AS ENUM ('INCLUDE', 'UNCERTAIN', 'EXCLUDE');
ALTER TABLE "ReferenceDecision" ALTER COLUMN "decision" TYPE "ReviewDecision" USING ("decision"::text::"ReviewDecision");
ALTER TABLE "ReferenceDecision" ADD COLUMN "reason" TEXT;
ALTER TABLE "ReferenceDecision" ADD COLUMN "note" TEXT;
ALTER TABLE "ReferenceDecision" ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'UPLOAD';
ALTER TABLE "ReferenceDecision" ADD COLUMN "seconds" INTEGER;
ALTER TABLE "ReferenceDecision" ADD COLUMN "decidedBy" TEXT;
ALTER TABLE "ReferenceDecision" ADD COLUMN "differenceCause" TEXT;
ALTER TABLE "ReferenceDecision" ADD COLUMN "differenceNote" TEXT;
ALTER TABLE "ReferenceDecision" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Papers that people read for the title and abstract screening, each on their own
CREATE TABLE "ReviewSet" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "seed" INTEGER,
    "population" INTEGER NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewSet_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReviewSet_studyId_idx" ON "ReviewSet"("studyId");
ALTER TABLE "ReviewSet" ADD CONSTRAINT "ReviewSet_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ReviewSetPaper" (
    "id" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ReviewSetPaper_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReviewSetPaper_setId_sourceId_key" ON "ReviewSetPaper"("setId", "sourceId");
CREATE INDEX "ReviewSetPaper_sourceId_idx" ON "ReviewSetPaper"("sourceId");
ALTER TABLE "ReviewSetPaper" ADD CONSTRAINT "ReviewSetPaper_setId_fkey" FOREIGN KEY ("setId") REFERENCES "ReviewSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReviewSetPaper" ADD CONSTRAINT "ReviewSetPaper_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;
