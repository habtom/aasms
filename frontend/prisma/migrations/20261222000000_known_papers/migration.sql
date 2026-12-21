-- Papers known to be relevant, for the search check

-- CreateTable
CREATE TABLE "KnownPaper" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "doi" TEXT,
    "year" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnownPaper_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnownPaper_studyId_idx" ON "KnownPaper"("studyId");

-- AddForeignKey
ALTER TABLE "KnownPaper" ADD CONSTRAINT "KnownPaper_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;
