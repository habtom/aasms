-- The text of each paper, page by page, for the search in the texts, and the words of every
-- text and record as that search reads them. The two "search" columns are written by hand:
-- Prisma would make plain columns, and here the database works them out and keeps them

-- AlterTable
ALTER TABLE "Source" ADD COLUMN     "search" tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce("title", '') || ' ' || coalesce("abstract", '') || ' ' || coalesce("venue", ''))) STORED;

-- CreateTable
CREATE TABLE "SourceText" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "pages" INTEGER NOT NULL,
    "characters" INTEGER NOT NULL,
    "problem" TEXT,
    "incomplete" TEXT,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceText_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceTextPage" (
    "id" TEXT NOT NULL,
    "textId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "search" tsvector GENERATED ALWAYS AS (to_tsvector('english', "text")) STORED,

    CONSTRAINT "SourceTextPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SourceText_sourceId_key" ON "SourceText"("sourceId");

-- CreateIndex
CREATE INDEX "SourceTextPage_textId_idx" ON "SourceTextPage"("textId");

-- CreateIndex
CREATE INDEX "SourceTextPage_search_idx" ON "SourceTextPage" USING GIN ("search" tsvector_ops);

-- AddForeignKey
ALTER TABLE "SourceText" ADD CONSTRAINT "SourceText_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceTextPage" ADD CONSTRAINT "SourceTextPage_textId_fkey" FOREIGN KEY ("textId") REFERENCES "SourceText"("id") ON DELETE CASCADE ON UPDATE CASCADE;
