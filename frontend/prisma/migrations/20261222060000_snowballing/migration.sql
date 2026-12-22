-- Snowballing after Wohlin (2014): rounds, the papers they go out from, and what they find

CREATE TYPE "SnowballState" AS ENUM ('OPEN', 'KNOWN', 'LEFT_OUT', 'TAKEN');
CREATE TYPE "SnowballDirection" AS ENUM ('BACKWARD', 'FORWARD');

CREATE TABLE "SnowballRound" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "backward" BOOLEAN NOT NULL,
    "forward" BOOLEAN NOT NULL,
    "yearFrom" INTEGER,
    "yearTo" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedBy" TEXT,
    "importBatchId" TEXT,

    CONSTRAINT "SnowballRound_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SnowballSeed" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "lookedUpAt" TIMESTAMP(3),
    "referenceCount" INTEGER,
    "citationCount" INTEGER,
    "problems" TEXT[],
    "error" TEXT,
    "details" JSONB,

    CONSTRAINT "SnowballSeed_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SnowballCandidate" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "state" "SnowballState" NOT NULL DEFAULT 'OPEN',
    "reason" TEXT,
    "decidedBy" TEXT,
    "sourceId" TEXT,
    "title" TEXT NOT NULL,
    "authors" TEXT[],
    "year" INTEGER,
    "publicationDate" TIMESTAMP(3),
    "venue" TEXT,
    "doi" TEXT,
    "abstract" TEXT,
    "url" TEXT,
    "type" TEXT,
    "language" TEXT,
    "retracted" BOOLEAN NOT NULL DEFAULT false,
    "citedBy" INTEGER,
    "openAlexId" TEXT,
    "semanticScholarId" TEXT,

    CONSTRAINT "SnowballCandidate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SnowballLink" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "seedId" TEXT NOT NULL,
    "direction" "SnowballDirection" NOT NULL,
    "contexts" TEXT[],

    CONSTRAINT "SnowballLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SnowballRound_importBatchId_key" ON "SnowballRound"("importBatchId");
CREATE UNIQUE INDEX "SnowballRound_studyId_number_key" ON "SnowballRound"("studyId", "number");

CREATE INDEX "SnowballSeed_sourceId_idx" ON "SnowballSeed"("sourceId");
CREATE UNIQUE INDEX "SnowballSeed_roundId_sourceId_key" ON "SnowballSeed"("roundId", "sourceId");

CREATE INDEX "SnowballCandidate_roundId_state_idx" ON "SnowballCandidate"("roundId", "state");
CREATE INDEX "SnowballCandidate_sourceId_idx" ON "SnowballCandidate"("sourceId");

CREATE INDEX "SnowballLink_seedId_idx" ON "SnowballLink"("seedId");
CREATE UNIQUE INDEX "SnowballLink_candidateId_seedId_direction_key" ON "SnowballLink"("candidateId", "seedId", "direction");

ALTER TABLE "SnowballRound" ADD CONSTRAINT "SnowballRound_studyId_fkey" FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SnowballRound" ADD CONSTRAINT "SnowballRound_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SnowballSeed" ADD CONSTRAINT "SnowballSeed_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "SnowballRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SnowballSeed" ADD CONSTRAINT "SnowballSeed_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SnowballCandidate" ADD CONSTRAINT "SnowballCandidate_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "SnowballRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SnowballCandidate" ADD CONSTRAINT "SnowballCandidate_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SnowballLink" ADD CONSTRAINT "SnowballLink_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "SnowballCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SnowballLink" ADD CONSTRAINT "SnowballLink_seedId_fkey" FOREIGN KEY ("seedId") REFERENCES "SnowballSeed"("id") ON DELETE CASCADE ON UPDATE CASCADE;
