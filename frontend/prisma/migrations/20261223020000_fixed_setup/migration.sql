-- The set-up of the screening that a study has fixed, to compare every run with
CREATE TABLE "FixedSetup" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "stage" "AnalysisStage" NOT NULL DEFAULT 'SCREENING',
    "runId" TEXT,
    "takenFrom" TEXT,
    "config" JSONB NOT NULL,
    "criteria" JSONB NOT NULL,
    "served" JSONB,
    "note" TEXT,
    "fixedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedAt" TIMESTAMP(3),
    "liftedBy" TEXT,

    CONSTRAINT "FixedSetup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FixedSetup_studyId_idx" ON "FixedSetup"("studyId");

-- CreateIndex
CREATE INDEX "FixedSetup_runId_idx" ON "FixedSetup"("runId");

-- AddForeignKey
ALTER TABLE "FixedSetup" ADD CONSTRAINT "FixedSetup_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedSetup" ADD CONSTRAINT "FixedSetup_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ScreeningRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
