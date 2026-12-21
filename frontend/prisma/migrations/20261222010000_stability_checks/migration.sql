-- Stability checks: a sample of screened papers screened once more

-- CreateTable
CREATE TABLE "StabilityCheck" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "sampleSize" INTEGER NOT NULL,
    "passedOnPopulation" INTEGER NOT NULL,
    "excludedPopulation" INTEGER NOT NULL,
    "runId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAWN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedBy" TEXT,

    CONSTRAINT "StabilityCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StabilityPaper" (
    "id" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "firstVerdict" "ScreeningVerdict" NOT NULL,
    "firstResult" JSONB,
    "secondVerdict" "ScreeningVerdict",
    "secondResult" JSONB,
    "error" TEXT,
    "screenedAt" TIMESTAMP(3),

    CONSTRAINT "StabilityPaper_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StabilityCheck_studyId_idx" ON "StabilityCheck"("studyId");

-- CreateIndex
CREATE INDEX "StabilityPaper_sourceId_idx" ON "StabilityPaper"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "StabilityPaper_checkId_sourceId_key" ON "StabilityPaper"("checkId", "sourceId");

-- AddForeignKey
ALTER TABLE "StabilityCheck" ADD CONSTRAINT "StabilityCheck_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StabilityPaper" ADD CONSTRAINT "StabilityPaper_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "StabilityCheck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StabilityPaper" ADD CONSTRAINT "StabilityPaper_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;
